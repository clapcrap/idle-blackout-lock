// Idle Blackout Lock - content script (overlay)
(() => {
  if (window.__blackoutInjected) return;
  window.__blackoutInjected = true;

  const OVERLAY_ID = "idle-blackout-overlay-v1";
  let locked = false;

  function blockEvent(e) {
    if (!locked) return;
    const overlay = document.getElementById(OVERLAY_ID);
    if (overlay && overlay.contains(e.target)) return; // allow passcode UI
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
  }

  const BLOCKED = ["click", "mousedown", "mouseup", "dblclick", "contextmenu", "wheel", "touchstart", "touchmove", "keydown", "keyup", "keypress"];
  BLOCKED.forEach(type => document.addEventListener(type, blockEvent, true));

  // Full-width -> half-width (in case a key arrives as full-width)
  function toHalfWidth(s) {
    return String(s).replace(/[\uFF01-\uFF5E]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).replace(/\u3000/g, " ");
  }

  function showOverlay() {
    locked = true;
    if (document.getElementById(OVERLAY_ID)) {
      const box = document.querySelector("#" + OVERLAY_ID + " #idle-blackout-code");
      if (box) box.focus();
      return;
    }
    const overlay = document.createElement("div");
    overlay.id = OVERLAY_ID;
    overlay.setAttribute("style", [
      "position:fixed", "inset:0", "width:100vw", "height:100vh",
      "background:#000", "z-index:2147483647", "display:flex",
      "flex-direction:column", "align-items:center", "justify-content:center",
      "font-family:system-ui,-apple-system,'Segoe UI',sans-serif", "color:#fff",
      "user-select:none", "cursor:default"
    ].join(";"));
    // NOTE: there is deliberately NO <input> and NO <form> here.
    // - A password field in a form makes Chrome's password manager offer
    //   to save the passcode for the site underneath.
    // - A text field lets the Japanese IME stay active and convert input.
    // - Chrome has no API to force the OS IME into alphanumeric mode
    //   (CSS ime-mode is obsolete and ignored by Chrome).
    // So the passcode is captured as raw keydown events on a focusable
    // <div>. No editable field is ever focused, so the IME never starts
    // composition and physical keys arrive as plain Latin characters.
    overlay.innerHTML = `
      <div style="font-size:15px;letter-spacing:.08em;color:#aaa;margin-bottom:18px;">LOCKED</div>
      <div style="display:flex;flex-direction:column;align-items:center;gap:12px;">
        <div id="idle-blackout-code" tabindex="0" role="textbox" aria-label="パスコード"
          style="background:#111;border:1px solid #444;border-radius:8px;color:#fff;font-size:20px;padding:12px 16px;text-align:center;width:240px;outline:none;letter-spacing:.2em;min-height:28px;cursor:text;">パスコードを入力</div>
        <div style="color:#888;font-size:12px;">入力が終わると自動で解除されます（Enter不要）</div>
        <button id="idle-blackout-submit" type="button" style="background:#fff;color:#000;border:0;border-radius:8px;font-size:15px;padding:10px 28px;cursor:pointer;">解除</button>
        <div id="idle-blackout-error" style="color:#ff6b6b;font-size:13px;height:18px;"></div>
      </div>`;
    (document.body || document.documentElement).appendChild(overlay);

    const box = overlay.querySelector("#idle-blackout-code");
    const error = overlay.querySelector("#idle-blackout-error");
    let entered = "";
    let passcodeLength = null; // null for passcodes set before v1.0.2
    let failTimer = null;

    chrome.runtime.sendMessage({ type: "GET_STATE" }).then(res => {
      if (res && res.ok && res.passcodeLength) passcodeLength = res.passcodeLength;
    }).catch(() => {});

    const render = () => {
      box.textContent = entered ? "\u25CF".repeat(entered.length) : "パスコードを入力";
      box.style.color = entered ? "#fff" : "#777";
    };
    const shake = () => overlay.animate(
      [{ transform: "translateX(0)" }, { transform: "translateX(-8px)" }, { transform: "translateX(8px)" }, { transform: "translateX(0)" }],
      { duration: 180 }
    );
    const clearFailTimer = () => { if (failTimer) { clearTimeout(failTimer); failTimer = null; } };

    async function verify(passcode) {
      // Concurrent verifies are fine (local hash compare only), and
      // gating them could swallow the final keystroke's attempt.
      try {
        const res = await chrome.runtime.sendMessage({ type: "VERIFY_PASSCODE", passcode });
        return !!(res && res.ok);
      } catch (_) {
        error.textContent = "拡張と通信できませんでした。ページを再読み込みしてください";
        return null;
      }
    }

    // Force attempt (Enter / button): a wrong code is cleared immediately.
    async function attemptForce() {
      if (!entered) { box.focus(); return; }
      const ok = await verify(entered);
      if (ok === true) hideOverlay();
      else if (ok === false) {
        error.textContent = "パスコードが違います";
        entered = "";
        render();
        shake();
        box.focus();
      }
    }

    // Auto attempt after typing, no Enter needed.
    async function onTyped() {
      clearFailTimer();
      error.textContent = "";
      if (passcodeLength) {
        if (entered.length === passcodeLength) await attemptForce();
        return;
      }
      // Length unknown (set before v1.0.2): try on every keystroke from
      // 4 chars on, without clearing on failure so longer codes still
      // work. If typing stops on a wrong code, show the error after 1.2s.
      if (entered.length >= 4) {
        const snapshot = entered;
        const ok = await verify(snapshot);
        if (ok === true) { hideOverlay(); return; }
        if (ok === false) {
          failTimer = setTimeout(() => {
            if (entered === snapshot && entered.length >= 4) {
              error.textContent = "パスコードが違います";
              entered = "";
              render();
              shake();
              box.focus();
            }
          }, 1200);
        }
      }
    }

    box.addEventListener("keydown", async (e) => {
      if (e.isComposing) return;
      if (e.key === "Backspace") {
        e.preventDefault();
        entered = entered.slice(0, -1);
        render();
        return;
      }
      if (e.key === "Escape") {
        entered = "";
        error.textContent = "";
        render();
        return;
      }
      if (e.key === "Enter") {
        e.preventDefault();
        await attemptForce();
        return;
      }
      if (e.key && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault(); // stop any IME / default handling for this key
        if (entered.length >= 32) return;
        entered += toHalfWidth(e.key);
        render();
        await onTyped();
      }
    });

    overlay.addEventListener("paste", async (e) => {
      e.preventDefault();
      const text = toHalfWidth((e.clipboardData || window.clipboardData || { getData: () => "" }).getData("text") || "").replace(/\s/g, "");
      if (!text) return;
      entered = (entered + text).slice(0, 32);
      render();
      await onTyped();
    });

    overlay.addEventListener("click", (e) => {
      if (e.target.id !== "idle-blackout-submit") box.focus();
    });

    overlay.querySelector("#idle-blackout-submit").addEventListener("click", attemptForce);

    setTimeout(() => box.focus(), 50);
  }

  function hideOverlay() {
    locked = false;
    const overlay = document.getElementById(OVERLAY_ID);
    if (overlay) overlay.remove();
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === "BLACKOUT_LOCK") showOverlay();
    if (msg.type === "BLACKOUT_UNLOCK") hideOverlay();
  });

  // If the tab was loaded / restored while already locked, cover it immediately
  chrome.runtime.sendMessage({ type: "IS_LOCKED" }).then(res => {
    if (res && res.locked) showOverlay();
  }).catch(() => {});
})();
