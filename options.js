const $ = id => document.getElementById(id);

async function init() {
  const state = await chrome.runtime.sendMessage({ type: "GET_STATE" });
  if (state && state.ok) {
    if (!state.hasPasscode) {
      $("current-wrap").style.display = "none";
      $("pass-msg").textContent = "まずパスコードを設定してください。";
    }
    $("lock-startup").checked = state.lockOnStartup !== false;
    $("idle").value = String(state.idleSeconds);
    // If saved value isn't in the list, add it
    if (!$("idle").value) {
      const opt = document.createElement("option");
      opt.value = String(state.idleSeconds);
      opt.textContent = Math.round(state.idleSeconds / 60) + "分";
      opt.selected = true;
      $("idle").appendChild(opt);
    }
  }
}

$("save-pass").addEventListener("click", async () => {
  const msg = $("pass-msg");
  const newPass = $("newpass").value;
  if (newPass.length < 4) { msg.textContent = "パスコードは4文字以上にしてください。"; msg.className = "msg err"; return; }
  if (newPass !== $("confirm").value) { msg.textContent = "確認用と一致しません。"; msg.className = "msg err"; return; }
  const res = await chrome.runtime.sendMessage({
    type: "SET_PASSCODE",
    currentPasscode: $("current").value,
    newPasscode: newPass
  });
  if (res && res.ok) {
    msg.textContent = "保存しました。"; msg.className = "msg ok";
    $("current-wrap").style.display = "";
    $("current").value = ""; $("newpass").value = ""; $("confirm").value = "";
  } else {
    msg.textContent = res && res.error === "wrong_current" ? "現在のパスコードが違います。" : "保存に失敗しました。";
    msg.className = "msg err";
  }
});

$("save-idle").addEventListener("click", async () => {
  await chrome.storage.local.set({ idleSeconds: Number($("idle").value) });
  const msg = $("idle-msg");
  msg.textContent = "保存しました。"; msg.className = "msg ok";
});

$("lock-startup").addEventListener("change", async (e) => {
  await chrome.storage.local.set({ lockOnStartup: e.target.checked });
  const msg = $("startup-msg");
  msg.textContent = "保存しました。"; msg.className = "msg ok";
});

$("lock-now").addEventListener("click", async () => {
  await chrome.runtime.sendMessage({ type: "LOCK_NOW" });
});

init();
