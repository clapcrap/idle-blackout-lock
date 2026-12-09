(async () => {
  const state = await chrome.runtime.sendMessage({ type: "GET_STATE" });
  const el = document.getElementById("status");
  const idle = document.getElementById("idle");
  if (state && state.ok) {
    el.textContent = state.hasPasscode
      ? `無操作 ${Math.round(state.idleSeconds / 60)} 分でブラックアウト${state.locked ? "（現在ロック中）" : ""}`
      : "パスコードが未設定です。設定を開いてください。";
    idle.value = String(state.idleSeconds);
  }
})();
document.getElementById("idle").addEventListener("change", async (e) => {
  await chrome.storage.local.set({ idleSeconds: Number(e.target.value) });
  document.getElementById("saved").textContent = "保存しました。";
  const state = await chrome.runtime.sendMessage({ type: "GET_STATE" });
  if (state && state.ok) {
    document.getElementById("status").textContent = `無操作 ${Math.round(state.idleSeconds / 60)} 分でブラックアウト${state.locked ? "（現在ロック中）" : ""}`;
  }
});
document.getElementById("lock").addEventListener("click", async () => {
  await chrome.runtime.sendMessage({ type: "LOCK_NOW" });
  window.close();
});
document.getElementById("settings").addEventListener("click", () => {
  chrome.runtime.openOptionsPage();
  window.close();
});
