/* Content script: realtime page reading, DOM inspection, keyboard events, and visual virtual mouse cursor control. */
(() => {
  if (window.__deepseekAgentContentLoaded) return;
  window.__deepseekAgentContentLoaded = true;

  // --- Visual Virtual Mouse Cursor Overlay & State ---
  const cursorState = {
    x: Math.round((window.innerWidth || 1024) / 2),
    y: Math.round((window.innerHeight || 768) / 2),
    lastHovered: null
  };

  let cursorEl = null;
  let rippleEl = null;
  let hideTimer = null;

  function ensureCursorOverlay() {
    if (cursorEl && document.documentElement.contains(cursorEl)) return;
    const host = document.body || document.documentElement;
    if (!host) return;

    cursorEl = document.createElement("div");
    cursorEl.id = "__deepseek-virtual-cursor";
    cursorEl.setAttribute("aria-hidden", "true");
    Object.assign(cursorEl.style, {
      position: "fixed",
      left: "0px",
      top: "0px",
      width: "24px",
      height: "24px",
      pointerEvents: "none",
      zIndex: "2147483647",
      transform: `translate3d(${cursorState.x}px, ${cursorState.y}px, 0)`,
      transition: "transform 160ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease",
      opacity: "0",
      filter: "drop-shadow(0 2px 4px rgba(0,0,0,0.45))"
    });
    cursorEl.innerHTML = `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M4 3L19.5 11.2L12.3 13.4L9.6 20.5L4 3Z" fill="#f77f00" stroke="#111111" stroke-width="1.8" stroke-linejoin="round"/></svg>`;

    rippleEl = document.createElement("div");
    rippleEl.id = "__deepseek-virtual-cursor-ripple";
    rippleEl.setAttribute("aria-hidden", "true");
    Object.assign(rippleEl.style, {
      position: "fixed",
      left: "0px",
      top: "0px",
      width: "26px",
      height: "26px",
      marginLeft: "-13px",
      marginTop: "-13px",
      borderRadius: "999px",
      border: "2.5px solid #f77f00",
      background: "rgba(247, 127, 0, 0.22)",
      pointerEvents: "none",
      zIndex: "2147483646",
      opacity: "0",
      transform: `translate3d(${cursorState.x}px, ${cursorState.y}px, 0) scale(0.4)`,
      transition: "transform 260ms ease-out, opacity 260ms ease-out"
    });

    host.appendChild(rippleEl);
    host.appendChild(cursorEl);
  }

  function showCursorAt(x, y, pulse = false) {
    ensureCursorOverlay();
    if (!cursorEl) return;
    cursorState.x = Math.max(0, Math.min(window.innerWidth - 1, Math.round(x)));
    cursorState.y = Math.max(0, Math.min(window.innerHeight - 1, Math.round(y)));
    cursorEl.style.opacity = "1";
    cursorEl.style.transform = `translate3d(${cursorState.x}px, ${cursorState.y}px, 0)`;

    if (pulse && rippleEl) {
      rippleEl.style.transition = "none";
      rippleEl.style.opacity = "0.95";
      rippleEl.style.transform = `translate3d(${cursorState.x}px, ${cursorState.y}px, 0) scale(0.35)`;
      void rippleEl.offsetWidth;
      rippleEl.style.transition = "transform 280ms ease-out, opacity 280ms ease-out";
      rippleEl.style.opacity = "0";
      rippleEl.style.transform = `translate3d(${cursorState.x}px, ${cursorState.y}px, 0) scale(1.45)`;
    }

    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      if (cursorEl) cursorEl.style.opacity = "0.45";
    }, 4500);
  }

  function getDeepElementFromPoint(x, y) {
    // Temporarily ensure overlay never intercepts hit-testing (pointer-events is none, but guard anyway)
    let el = document.elementFromPoint(x, y);
    while (el && el.shadowRoot) {
      const inner = el.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === el) break;
      el = inner;
    }
    return el;
  }

  function buildPointerInit(x, y, button = 0, buttons = 0, detail = 0) {
    return {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      clientX: x,
      clientY: y,
      screenX: Math.round((window.screenX || 0) + x),
      screenY: Math.round((window.screenY || 0) + y),
      button,
      buttons,
      detail,
      pointerId: 1,
      pointerType: "mouse",
      isPrimary: true
    };
  }

  function dispatchHoverTransition(target, x, y, buttons = 0) {
    const prev = cursorState.lastHovered;
    if (prev && prev !== target && document.contains(prev)) {
      const leaveInit = { ...buildPointerInit(x, y, 0, buttons, 0), relatedTarget: target };
      try { prev.dispatchEvent(new PointerEvent("pointerout", leaveInit)); } catch {}
      try { prev.dispatchEvent(new MouseEvent("mouseout", leaveInit)); } catch {}
      if (!target || !prev.contains(target)) {
        try { prev.dispatchEvent(new PointerEvent("pointerleave", { ...leaveInit, bubbles: false })); } catch {}
        try { prev.dispatchEvent(new MouseEvent("mouseleave", { ...leaveInit, bubbles: false })); } catch {}
      }
    }
    if (target) {
      const enterInit = { ...buildPointerInit(x, y, 0, buttons, 0), relatedTarget: prev };
      try { target.dispatchEvent(new PointerEvent("pointerover", enterInit)); } catch {}
      try { target.dispatchEvent(new MouseEvent("mouseover", enterInit)); } catch {}
      if (!prev || !target.contains(prev)) {
        try { target.dispatchEvent(new PointerEvent("pointerenter", { ...enterInit, bubbles: false })); } catch {}
        try { target.dispatchEvent(new MouseEvent("mouseenter", { ...enterInit, bubbles: false })); } catch {}
      }
      try { target.dispatchEvent(new PointerEvent("pointermove", buildPointerInit(x, y, 0, buttons, 0))); } catch {}
      try { target.dispatchEvent(new MouseEvent("mousemove", buildPointerInit(x, y, 0, buttons, 0))); } catch {}
    }
    cursorState.lastHovered = target || null;
  }

  function resolveTargetPoint(msg) {
    if (msg.selector) {
      const el = document.querySelector(msg.selector);
      if (!el) throw new Error("No element matched that selector.");
      if (!isVisible(el)) throw new Error("The selected element is not visible.");
      el.scrollIntoView({ behavior: "instant", block: "center", inline: "center" });
      const r = el.getBoundingClientRect();
      const offsetX = typeof msg.offsetX === "number" ? msg.offsetX : r.width / 2;
      const offsetY = typeof msg.offsetY === "number" ? msg.offsetY : r.height / 2;
      const x = Math.max(0, Math.min(window.innerWidth - 1, Math.round(r.left + offsetX)));
      const y = Math.max(0, Math.min(window.innerHeight - 1, Math.round(r.top + offsetY)));
      return { x, y, requestedEl: el };
    }
    if (typeof msg.x === "number" && typeof msg.y === "number") {
      const x = Math.max(0, Math.min(window.innerWidth - 1, Math.round(msg.x)));
      const y = Math.max(0, Math.min(window.innerHeight - 1, Math.round(msg.y)));
      return { x, y, requestedEl: null };
    }
    return { x: cursorState.x, y: cursorState.y, requestedEl: null };
  }

  function performMouseClickAt(x, y, buttonName = "left", clickCount = 1) {
    const buttonMap = { left: 0, middle: 1, right: 2 };
    const button = buttonMap[buttonName] ?? 0;
    const buttonsMask = button === 2 ? 2 : button === 1 ? 4 : 1;

    showCursorAt(x, y, true);
    const hitEl = getDeepElementFromPoint(x, y) || document.body;
    dispatchHoverTransition(hitEl, x, y, 0);

    for (let c = 1; c <= clickCount; c++) {
      const downInit = buildPointerInit(x, y, button, buttonsMask, c);
      const upInit = buildPointerInit(x, y, button, 0, c);
      try { hitEl.dispatchEvent(new PointerEvent("pointerdown", downInit)); } catch {}
      hitEl.dispatchEvent(new MouseEvent("mousedown", downInit));
      if (c === 1 && typeof hitEl.focus === "function") {
        try { hitEl.focus({ preventScroll: true }); } catch {}
      }
      try { hitEl.dispatchEvent(new PointerEvent("pointerup", upInit)); } catch {}
      hitEl.dispatchEvent(new MouseEvent("mouseup", upInit));

      if (button === 0) {
        hitEl.dispatchEvent(new MouseEvent("click", upInit));
      } else if (button === 2) {
        hitEl.dispatchEvent(new MouseEvent("contextmenu", upInit));
      }
    }

    if (button === 0 && clickCount === 2) {
      hitEl.dispatchEvent(new MouseEvent("dblclick", buildPointerInit(x, y, 0, 0, 2)));
    }
    return hitEl;
  }

  function performMouseDrag(fromX, fromY, toX, toY, steps = 10) {
    showCursorAt(fromX, fromY, true);
    const startEl = getDeepElementFromPoint(fromX, fromY) || document.body;
    dispatchHoverTransition(startEl, fromX, fromY, 0);

    const downInit = buildPointerInit(fromX, fromY, 0, 1, 1);
    try { startEl.dispatchEvent(new PointerEvent("pointerdown", downInit)); } catch {}
    startEl.dispatchEvent(new MouseEvent("mousedown", downInit));

    const totalSteps = Math.max(2, Math.min(30, Number(steps) || 10));
    for (let s = 1; s <= totalSteps; s++) {
      const t = s / totalSteps;
      const cx = Math.round(fromX + (toX - fromX) * t);
      const cy = Math.round(fromY + (toY - fromY) * t);
      cursorState.x = cx;
      cursorState.y = cy;
      const overEl = getDeepElementFromPoint(cx, cy) || startEl;
      dispatchHoverTransition(overEl, cx, cy, 1);
    }

    showCursorAt(toX, toY, true);
    const endEl = getDeepElementFromPoint(toX, toY) || startEl;
    const upInit = buildPointerInit(toX, toY, 0, 0, 1);
    try { endEl.dispatchEvent(new PointerEvent("pointerup", upInit)); } catch {}
    endEl.dispatchEvent(new MouseEvent("mouseup", upInit));
    if (endEl === startEl) {
      endEl.dispatchEvent(new MouseEvent("click", upInit));
    }
    return { startEl, endEl };
  }

  // --- Page Snapshot & Real-time SPA Observers ---
  function buildPageSnapshot() {
    const selection = (window.getSelection?.()?.toString() || "").trim().slice(0, 2000);
    const headings = [...document.querySelectorAll("h1, h2, h3")]
      .slice(0, 20)
      .map(h => (h.innerText || "").trim())
      .filter(Boolean)
      .map(t => t.slice(0, 140));

    return {
      ok: true,
      title: document.title || "",
      url: location.href,
      readyState: document.readyState,
      viewport: {
        width: window.innerWidth,
        height: window.innerHeight,
        scrollX: Math.round(window.scrollX),
        scrollY: Math.round(window.scrollY)
      },
      cursor: { x: cursorState.x, y: cursorState.y },
      selection,
      headings,
      text: (document.body?.innerText || "").slice(0, 14000),
      capturedAt: Date.now()
    };
  }

  let notifyTimer = null;
  function notifyPageChanged(reason) {
    clearTimeout(notifyTimer);
    notifyTimer = setTimeout(() => {
      try {
        browser.runtime.sendMessage({
          type: "PAGE_STATE_CHANGED",
          reason,
          page: buildPageSnapshot()
        }).catch(() => {});
      } catch {}
    }, 250);
  }

  const origPushState = history.pushState;
  const origReplaceState = history.replaceState;
  history.pushState = function (...args) {
    const res = origPushState.apply(this, args);
    notifyPageChanged("pushState");
    return res;
  };
  history.replaceState = function (...args) {
    const res = origReplaceState.apply(this, args);
    notifyPageChanged("replaceState");
    return res;
  };
  window.addEventListener("popstate", () => notifyPageChanged("popstate"));
  window.addEventListener("hashchange", () => notifyPageChanged("hashchange"));

  let lastTitle = document.title;
  const titleObserver = new MutationObserver(() => {
    if (document.title !== lastTitle) {
      lastTitle = document.title;
      notifyPageChanged("title");
    }
  });
  if (document.documentElement) {
    titleObserver.observe(document.documentElement, { subtree: true, childList: true });
  }

  function cssEscapeVal(val) {
    return typeof CSS !== "undefined" && CSS.escape
      ? CSS.escape(val)
      : String(val).replace(/["\\]/g, "\\$&");
  }

  function buildReliableSelector(el) {
    if (!el || !(el instanceof Element)) return "";
    if (el.id && document.querySelectorAll("#" + cssEscapeVal(el.id)).length === 1) {
      return "#" + cssEscapeVal(el.id);
    }
    const tag = el.tagName.toLowerCase();
    const attrCandidates = ["data-testid", "aria-label", "name", "placeholder", "title", "role", "type"];
    for (const attr of attrCandidates) {
      const val = el.getAttribute(attr);
      if (!val) continue;
      const sel = `${tag}[${attr}="${cssEscapeVal(val)}"]`;
      try {
        if (document.querySelectorAll(sel).length === 1) return sel;
      } catch {}
    }
    if (el.isContentEditable) {
      const role = el.getAttribute("role");
      const label = el.getAttribute("aria-label");
      if (role && label) {
        const sel = `[role="${cssEscapeVal(role)}"][aria-label="${cssEscapeVal(label)}"]`;
        try { if (document.querySelectorAll(sel).length === 1) return sel; } catch {}
      }
      if (document.querySelectorAll('[contenteditable="true"]').length === 1) {
        return '[contenteditable="true"]';
      }
    }
    const parts = [];
    let cur = el;
    while (cur && cur.nodeType === 1 && cur !== document.body && parts.length < 5) {
      let part = cur.tagName.toLowerCase();
      if (cur.id) {
        parts.unshift("#" + cssEscapeVal(cur.id));
        break;
      }
      const parent = cur.parentElement;
      if (parent) {
        const siblings = [...parent.children].filter(c => c.tagName === cur.tagName);
        if (siblings.length > 1) {
          part += `:nth-of-type(${siblings.indexOf(cur) + 1})`;
        }
      }
      parts.unshift(part);
      cur = parent;
    }
    return parts.join(" > ");
  }

  function serializeElement(el) {
    const attrs = {};
    for (const attr of ["id", "name", "type", "role", "aria-label", "aria-disabled", "data-testid", "placeholder", "title", "value", "href", "contenteditable"]) {
      const v = el.getAttribute(attr);
      if (v !== null && v !== "") attrs[attr] = v.slice(0, 180);
    }
    const rect = el.getBoundingClientRect();
    const cx = Math.round(rect.left + rect.width / 2);
    const cy = Math.round(rect.top + rect.height / 2);
    return {
      tag: el.tagName.toLowerCase(),
      selector: buildReliableSelector(el),
      text: (el.innerText || el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 140),
      visible: isVisible(el),
      disabled: !!el.disabled || el.getAttribute("aria-disabled") === "true",
      center: { x: cx, y: cy },
      rect: { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.width), h: Math.round(rect.height) },
      attributes: attrs
    };
  }

  function isElementHighRisk(el) {
    if (!el) return { highRisk: false, reason: "" };
    const checkEl = el.closest?.("button, a, [role='button'], [role='menuitem'], input, [aria-label]") || el;
    const text = [
      checkEl.innerText,
      checkEl.getAttribute?.("aria-label"),
      checkEl.getAttribute?.("title"),
      checkEl.getAttribute?.("value"),
      checkEl.getAttribute?.("data-testid")
    ].filter(Boolean).join(" ").trim().toLowerCase();
    const type = (checkEl.getAttribute?.("type") || "").toLowerCase();
    const formSubmit = type === "submit" || (checkEl.tagName === "BUTTON" && checkEl.closest("form") && type !== "button");
    const riskyWords = /\b(pay|payment|purchase|buy|checkout|delete|remove|erase|cancel subscription|unsubscribe|publish|post|send|submit|confirm|transfer|withdraw|place order|book now|change password|reset password|sign out|log out)\b/i;
    const highRisk = !!formSubmit || riskyWords.test(text);
    return {
      highRisk,
      reason: highRisk
        ? `Target (${buildReliableSelector(checkEl) || checkEl.tagName.toLowerCase()}) appears to submit a form or perform a financial, destructive, publishing, sending, or account action.`
        : ""
    };
  }

  function resolveKeyMeta(keyInput) {
    const raw = String(keyInput || "Enter").trim();
    const map = {
      enter: { key: "Enter", code: "Enter", keyCode: 13 },
      return: { key: "Enter", code: "Enter", keyCode: 13 },
      tab: { key: "Tab", code: "Tab", keyCode: 9 },
      escape: { key: "Escape", code: "Escape", keyCode: 27 },
      esc: { key: "Escape", code: "Escape", keyCode: 27 },
      space: { key: " ", code: "Space", keyCode: 32 },
      " ": { key: " ", code: "Space", keyCode: 32 },
      backspace: { key: "Backspace", code: "Backspace", keyCode: 8 },
      delete: { key: "Delete", code: "Delete", keyCode: 46 },
      arrowup: { key: "ArrowUp", code: "ArrowUp", keyCode: 38 },
      arrowdown: { key: "ArrowDown", code: "ArrowDown", keyCode: 40 },
      arrowleft: { key: "ArrowLeft", code: "ArrowLeft", keyCode: 37 },
      arrowright: { key: "ArrowRight", code: "ArrowRight", keyCode: 39 }
    };
    const found = map[raw.toLowerCase()];
    if (found) return found;
    if (raw.length === 1) {
      const upper = raw.toUpperCase();
      return {
        key: raw,
        code: /[A-Z]/.test(upper) ? `Key${upper}` : /[0-9]/.test(raw) ? `Digit${raw}` : raw,
        keyCode: upper.charCodeAt(0)
      };
    }
    return { key: raw, code: raw, keyCode: 0 };
  }

  browser.runtime.onMessage.addListener((msg) => {
    try {
      if (msg.type === "READ_PAGE") {
        return Promise.resolve(buildPageSnapshot());
      }
      if (msg.type === "INSPECT_ELEMENTS") {
        const defaultQuery = 'button, a[href], input, textarea, select, [role="button"], [role="textbox"], [role="link"], [role="menuitem"], [contenteditable="true"], [data-testid], [aria-label]';
        const query = (msg.selector && String(msg.selector).trim()) || defaultQuery;
        const limit = Math.max(1, Math.min(80, Number(msg.limit) || 40));
        const textFilter = msg.textFilter ? String(msg.textFilter).trim().toLowerCase() : "";
        const includeHidden = !!msg.includeHidden;

        const matches = [...document.querySelectorAll(query)];
        const items = [];
        for (const el of matches) {
          if (!includeHidden && !isVisible(el)) continue;
          const info = serializeElement(el);
          if (textFilter) {
            const hay = `${info.text} ${JSON.stringify(info.attributes)}`.toLowerCase();
            if (!hay.includes(textFilter)) continue;
          }
          items.push(info);
          if (items.length >= limit) break;
        }
        return Promise.resolve({ ok: true, count: items.length, cursor: { x: cursorState.x, y: cursorState.y }, elements: items });
      }
      if (msg.type === "CLASSIFY_MOUSE") {
        const action = msg.action || "move";
        if (action === "move" || action === "hover" || action === "wheel") {
          return Promise.resolve({ ok: true, highRisk: false });
        }
        if (action === "drag") {
          const from = typeof msg.fromX === "number" && typeof msg.fromY === "number"
            ? { x: msg.fromX, y: msg.fromY }
            : resolveTargetPoint({ selector: msg.fromSelector });
          const to = typeof msg.toX === "number" && typeof msg.toY === "number"
            ? { x: msg.toX, y: msg.toY }
            : resolveTargetPoint({ selector: msg.toSelector });
          const startEl = getDeepElementFromPoint(from.x, from.y);
          const endEl = getDeepElementFromPoint(to.x, to.y);
          const r1 = isElementHighRisk(startEl);
          const r2 = isElementHighRisk(endEl);
          return Promise.resolve({
            ok: true,
            highRisk: r1.highRisk || r2.highRisk,
            reason: r1.reason || r2.reason || ""
          });
        }
        const pt = resolveTargetPoint(msg);
        const hitEl = pt.requestedEl || getDeepElementFromPoint(pt.x, pt.y);
        const risk = isElementHighRisk(hitEl);
        return Promise.resolve({ ok: true, highRisk: risk.highRisk, reason: risk.reason });
      }
      if (msg.type === "MOUSE_CONTROL") {
        const action = String(msg.action || "move").toLowerCase();
        if (action === "move" || action === "hover") {
          const pt = resolveTargetPoint(msg);
          showCursorAt(pt.x, pt.y, false);
          const hitEl = getDeepElementFromPoint(pt.x, pt.y) || document.body;
          dispatchHoverTransition(hitEl, pt.x, pt.y, 0);
          notifyPageChanged("mouse_move");
          return Promise.resolve({
            ok: true,
            x: pt.x,
            y: pt.y,
            hoveredElement: serializeElement(hitEl),
            description: `Moved cursor to (${pt.x}, ${pt.y}) over ${buildReliableSelector(hitEl) || hitEl.tagName.toLowerCase()}.`
          });
        }
        if (action === "click" || action === "double_click" || action === "right_click") {
          const pt = resolveTargetPoint(msg);
          const button = action === "right_click" ? "right" : (msg.button || "left");
          const count = action === "double_click" ? 2 : 1;
          const hitEl = performMouseClickAt(pt.x, pt.y, button, count);
          notifyPageChanged("mouse_click");
          return Promise.resolve({
            ok: true,
            x: pt.x,
            y: pt.y,
            clickedElement: serializeElement(hitEl),
            description: `Performed ${action} (${button}) at (${pt.x}, ${pt.y}) on ${buildReliableSelector(hitEl) || hitEl.tagName.toLowerCase()}.`
          });
        }
        if (action === "drag") {
          const from = typeof msg.fromX === "number" && typeof msg.fromY === "number"
            ? { x: Math.round(msg.fromX), y: Math.round(msg.fromY) }
            : resolveTargetPoint({ selector: msg.fromSelector });
          const to = typeof msg.toX === "number" && typeof msg.toY === "number"
            ? { x: Math.round(msg.toX), y: Math.round(msg.toY) }
            : resolveTargetPoint({ selector: msg.toSelector });
          const { startEl, endEl } = performMouseDrag(from.x, from.y, to.x, to.y, msg.steps);
          notifyPageChanged("mouse_drag");
          return Promise.resolve({
            ok: true,
            from,
            to,
            fromElement: serializeElement(startEl),
            toElement: serializeElement(endEl),
            description: `Dragged mouse from (${from.x}, ${from.y}) to (${to.x}, ${to.y}).`
          });
        }
        if (action === "wheel") {
          const pt = resolveTargetPoint(msg);
          showCursorAt(pt.x, pt.y, false);
          const hitEl = getDeepElementFromPoint(pt.x, pt.y) || document.body;
          const deltaX = Number(msg.deltaX) || 0;
          const deltaY = Number(msg.deltaY) || 400;
          hitEl.dispatchEvent(new WheelEvent("wheel", {
            ...buildPointerInit(pt.x, pt.y, 0, 0, 0),
            deltaX,
            deltaY,
            deltaMode: 0
          }));
          window.scrollBy({ left: deltaX, top: deltaY, behavior: "smooth" });
          notifyPageChanged("mouse_wheel");
          return Promise.resolve({
            ok: true,
            x: pt.x,
            y: pt.y,
            description: `Dispatched wheel (${deltaX}, ${deltaY}) at (${pt.x}, ${pt.y}).`
          });
        }
        throw new Error("Unsupported mouse action: " + action);
      }
      if (msg.type === "PRESS_KEY") {
        const target = msg.selector ? document.querySelector(msg.selector) : (document.activeElement || document.body);
        if (msg.selector && !target) throw new Error("No element matched that selector.");
        if (target && typeof target.focus === "function") target.focus();

        const meta = resolveKeyMeta(msg.key);
        const eventInit = {
          key: meta.key,
          code: meta.code,
          keyCode: meta.keyCode,
          which: meta.keyCode,
          ctrlKey: !!msg.ctrlKey,
          shiftKey: !!msg.shiftKey,
          altKey: !!msg.altKey,
          metaKey: !!msg.metaKey,
          bubbles: true,
          cancelable: true,
          composed: true
        };

        const downOk = target.dispatchEvent(new KeyboardEvent("keydown", eventInit));
        target.dispatchEvent(new KeyboardEvent("keypress", eventInit));
        target.dispatchEvent(new KeyboardEvent("keyup", eventInit));

        if (meta.key === "Enter" && !msg.shiftKey && downOk && target instanceof HTMLInputElement && target.form) {
          if (typeof target.form.requestSubmit === "function") target.form.requestSubmit();
          else target.form.submit();
        }

        notifyPageChanged("press_key");
        return Promise.resolve({
          ok: true,
          description: `Dispatched ${meta.key} key events on ${buildReliableSelector(target) || target.tagName.toLowerCase()}.`
        });
      }
      if (msg.type === "GET_LINKS") {
        const links = [...document.querySelectorAll("a[href]")].slice(0, 100).map(a => ({
          text: (a.innerText || a.getAttribute("aria-label") || "").trim().slice(0, 180),
          href: a.href
        }));
        return Promise.resolve({ ok: true, links });
      }
      if (msg.type === "CLASSIFY_CLICK") {
        const el = document.querySelector(msg.selector);
        if (!el) return Promise.resolve({ ok: false, highRisk: false });
        const risk = isElementHighRisk(el);
        return Promise.resolve({ ok: true, highRisk: risk.highRisk, reason: risk.reason });
      }
      if (msg.type === "CLASSIFY_TYPE") {
        const el = document.querySelector(msg.selector);
        if (!el) return Promise.resolve({ ok: false, sensitive: false });
        const type = (el.getAttribute("type") || "").toLowerCase();
        const name = [el.getAttribute("name"), el.id, el.getAttribute("autocomplete"), el.getAttribute("aria-label"), el.getAttribute("placeholder")].join(" ").toLowerCase();
        const sensitiveType = ["password", "hidden"].includes(type);
        const sensitiveWords = /(pass(word)?|credit.?card|card.?number|cvv|cvc|csc|security.?code|iban|bank|routing|secret|token|otp|one.?time.?code|verification.?code|pin)/i;
        const sensitive = sensitiveType || sensitiveWords.test(name) || /^(cc-|new-password|current-password|one-time-code)/.test(el.getAttribute("autocomplete") || "");
        return Promise.resolve({ ok: true, sensitive, reason: sensitive ? "The target appears to be a password, payment, authentication, or other sensitive field." : "" });
      }
      if (msg.type === "CLICK") {
        const el = document.querySelector(msg.selector);
        if (!el) throw new Error("No element matched that selector.");
        if (!isVisible(el)) throw new Error("The selected element is not visible.");
        const r = el.getBoundingClientRect();
        showCursorAt(r.left + r.width / 2, r.top + r.height / 2, true);
        el.click();
        notifyPageChanged("click");
        return Promise.resolve({ ok: true, description: "Clicked selected element." });
      }
      if (msg.type === "TYPE") {
        const el = document.querySelector(msg.selector);
        if (!el || !isVisible(el)) throw new Error("No visible input matched that selector.");
        if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el.isContentEditable)) throw new Error("Selected element is not an editable input.");
        const r = el.getBoundingClientRect();
        showCursorAt(r.left + r.width / 2, r.top + r.height / 2, false);
        el.focus();
        if (el.isContentEditable) {
          el.textContent = String(msg.text ?? "");
          el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: String(msg.text ?? "") }));
        } else {
          const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")?.set;
          if (setter) setter.call(el, String(msg.text ?? "")); else el.value = String(msg.text ?? "");
          el.dispatchEvent(new Event("input", { bubbles: true }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
        }
        return Promise.resolve({ ok: true, description: "Text entered. Form was NOT submitted." });
      }
      if (msg.type === "SUBMIT_FORM") {
        const target = document.querySelector(msg.selector);
        if (!target) throw new Error("No element or form matched that selector.");
        if (!isVisible(target)) throw new Error("The selected target is not visible.");

        if (target instanceof HTMLFormElement) {
          if (typeof target.requestSubmit === "function") target.requestSubmit();
          else target.submit();
          notifyPageChanged("submit");
          return Promise.resolve({ ok: true, description: "Form submission requested." });
        }

        const role = (target.getAttribute("role") || "").toLowerCase();
        const isInputOrEditor = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target.isContentEditable;
        if (!isInputOrEditor || role === "button" || target instanceof HTMLButtonElement || target instanceof HTMLAnchorElement) {
          if (target.disabled || target.getAttribute("aria-disabled") === "true") {
            throw new Error("The selected submit control is disabled.");
          }
          const r = target.getBoundingClientRect();
          showCursorAt(r.left + r.width / 2, r.top + r.height / 2, true);
          target.click();
          notifyPageChanged("submit_click");
          return Promise.resolve({ ok: true, description: "Clicked submit/send target control." });
        }

        const parentForm = target.closest("form");
        if (parentForm) {
          if (typeof parentForm.requestSubmit === "function") parentForm.requestSubmit();
          else parentForm.submit();
          notifyPageChanged("submit");
          return Promise.resolve({ ok: true, description: "Parent form submission requested." });
        }

        throw new Error("Target is neither a <form>, a clickable send/submit control, nor inside a <form>. Pass a button selector or use press_key with Enter.");
      }
      if (msg.type === "SCROLL") {
        const amount = Math.max(100, Math.min(1200, Number(msg.amount) || 600));
        window.scrollBy({ top: msg.direction === "up" ? -amount : amount, behavior: "smooth" });
        return Promise.resolve({ ok: true, description: "Scroll requested." });
      }
    } catch (e) {
      return Promise.resolve({ ok: false, error: String(e.message || e) });
    }
  });

  function isVisible(el) {
    const r = el.getBoundingClientRect(), s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
  }

  notifyPageChanged("loaded");
})();
