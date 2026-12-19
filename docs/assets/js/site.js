/* Finance mosaix docs: theme toggle, table of contents, mobile navigation,
   search loader, wide tables and the image dialog.
   No build step, no dependencies. */
(function () {
  "use strict";

  var root = document.documentElement;
  var KEY = "mosaix-docs-theme";
  var base = root.dataset.base || "/";

  // ---- Theme ---------------------------------------------------------------

  function systemDark() {
    return window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches;
  }
  function effectiveTheme() {
    return root.dataset.theme || (systemDark() ? "dark" : "light");
  }
  function setTheme(mode) {
    root.dataset.theme = mode;
    try { localStorage.setItem(KEY, mode); } catch (e) { /* private mode */ }
    document.dispatchEvent(new CustomEvent("mosaix:themechange", { detail: mode }));
  }
  function initTheme() {
    var btn = document.getElementById("theme-toggle");
    if (!btn) return;
    btn.addEventListener("click", function () {
      setTheme(effectiveTheme() === "dark" ? "light" : "dark");
    });
  }

  // ---- Table of contents -----------------------------------------------------

  function initToc() {
    var toc = document.getElementById("toc");
    var body = document.querySelector(".doc-body");
    if (!toc || !body) return;
    buildToc(toc, body);
  }

  function buildToc(toc, body) {
    toc.innerHTML = "";
    var heads = Array.prototype.filter.call(body.querySelectorAll("h2[id], h3[id]"), function (h) {
      return !h.closest(".hero");
    });
    toc.hidden = heads.length < 2;
    if (heads.length < 2) return;

    var title = document.createElement("p");
    title.className = "toc__title";
    title.textContent = "On this page";
    var list = document.createElement("ul");
    var links = {};
    heads.forEach(function (h) {
      var li = document.createElement("li");
      li.className = h.tagName === "H3" ? "toc-h3" : "toc-h2";
      var a = document.createElement("a");
      a.href = "#" + h.id;
      a.textContent = h.textContent.trim();
      li.appendChild(a);
      list.appendChild(li);
      links[h.id] = a;
    });
    toc.appendChild(title);
    toc.appendChild(list);
    toc.hidden = false;

    if (!("IntersectionObserver" in window)) return;
    var visible = {};
    var current = null;
    var observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) { visible[e.target.id] = e.isIntersecting; });
      var first = heads.find(function (h) { return visible[h.id]; });
      if (!first) return;
      if (current) current.classList.remove("is-active");
      current = links[first.id];
      current.classList.add("is-active");
    }, { rootMargin: "-60px 0px -65% 0px" });
    heads.forEach(function (h) { observer.observe(h); });
  }

  // ---- Wide tables scroll in their own box -----------------------------------

  function wrapTables() {
    document.querySelectorAll(".doc-body table").forEach(function (t) {
      if (t.parentElement.classList.contains("table-wrap")) return;
      var wrap = document.createElement("div");
      wrap.className = "table-wrap";
      t.parentNode.insertBefore(wrap, t);
      wrap.appendChild(t);
    });
  }

  // ---- Images open enlarged in a dialog --------------------------------------

  // Content images open the whole image. Images inside a link and SVGs stay as they are.
  function initLightbox() {
    var body = document.querySelector(".doc-body");
    if (!body || typeof HTMLDialogElement === "undefined") return;
    var items = Array.prototype.filter.call(body.querySelectorAll("img"), function (el) {
      if (el.closest("a")) return false;
      return !/\.svg(\?|$)/.test(sourceOf(el));
    });
    if (!items.length) return;

    var dialog = document.createElement("dialog");
    dialog.className = "lightbox";
    dialog.setAttribute("aria-label", "Enlarged image");
    dialog.innerHTML = '<button type="button" class="lightbox__close" aria-label="Close">&times;</button><img class="lightbox__img" alt="">';
    document.body.appendChild(dialog);
    var big = dialog.querySelector(".lightbox__img");
    dialog.addEventListener("click", function () { dialog.close(); });
    dialog.addEventListener("close", function () { big.removeAttribute("src"); });

    items.forEach(function (el) {
      el.classList.add("zoomable");
      el.setAttribute("tabindex", "0");
      el.setAttribute("role", "button");
      var label = el.getAttribute("alt") || "";
      el.setAttribute("aria-label", "Enlarge image" + (label ? ": " + label : ""));
      function open(e) {
        e.preventDefault();
        e.stopPropagation();
        big.src = sourceOf(el);
        big.alt = label;
        dialog.showModal();
      }
      el.addEventListener("click", open);
      el.addEventListener("keydown", function (e) {
        if (e.key === "Enter" || e.key === " ") open(e);
      });
    });
  }

  function sourceOf(el) {
    return el.currentSrc || el.src || "";
  }

  // ---- Mobile navigation -----------------------------------------------------

  function initNav() {
    var btn = document.getElementById("nav-toggle");
    var backdrop = document.getElementById("nav-backdrop");
    var sidebar = document.getElementById("sidebar");
    if (!btn || !backdrop || !sidebar) return;
    function set(open) {
      document.body.classList.toggle("nav-open", open);
      backdrop.hidden = !open;
      btn.setAttribute("aria-expanded", String(open));
      btn.setAttribute("aria-label", open ? "Close navigation" : "Open navigation");
    }
    btn.addEventListener("click", function () { set(!document.body.classList.contains("nav-open")); });
    backdrop.addEventListener("click", function () { set(false); });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape") set(false); });
    sidebar.addEventListener("click", function (e) { if (e.target.closest("a")) set(false); });
    var cur = sidebar.querySelector('[aria-current="page"]');
    if (cur) {
      var sr = sidebar.getBoundingClientRect(), cr = cur.getBoundingClientRect();
      sidebar.scrollTop += cr.top - sr.top - sidebar.clientHeight / 2 + cr.height / 2;
    }
  }

  // ---- Search (Pagefind) -----------------------------------------------------

  function initSearch() {
    var box = document.getElementById("doc-search");
    var trigger = document.getElementById("search-trigger");
    if (!box || !trigger || !window.fetch) return;
    fetch(base + "pagefind/pagefind-entry.json", { method: "HEAD" }).then(function (r) {
      if (r.ok) box.hidden = false;
    }).catch(function () {});

    var loaded = false;
    function load() {
      if (loaded) return;
      loaded = true;
      var css = document.createElement("link");
      css.rel = "stylesheet";
      css.href = base + "pagefind/pagefind-ui.css";
      document.head.appendChild(css);
      var s = document.createElement("script");
      s.src = base + "pagefind/pagefind-ui.js";
      s.onload = function () {
        trigger.remove();
        /* global PagefindUI */
        new PagefindUI({ element: "#doc-search", showSubResults: true, showImages: false, resetStyles: false });
        var input = box.querySelector("input");
        if (input) input.focus();
      };
      document.head.appendChild(s);
    }
    trigger.addEventListener("click", load);
    document.addEventListener("keydown", function (e) {
      if (e.key === "/" && !/^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName)) {
        e.preventDefault();
        load();
      }
    });
  }

  // ---- Start -----------------------------------------------------------------

  window.MosaixDocs = { setTheme: setTheme };
  initTheme();
  wrapTables();
  initToc();
  initLightbox();
  initNav();
  initSearch();
})();
