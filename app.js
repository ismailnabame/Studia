// Studia app. Settings live in config.js (loaded first).
const { createClient } = supabase;
const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const $ = (id) => document.getElementById(id);
const mk = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

let mode = "signin", currentUser = null, profile = null, sending = false;
let lastUid, practiceBusy = false, toastTimer, practiceLoadedFor = null, fromPop = false, abortCtl = null, installEvt = null, savedName = "", payBusy = false, pendingReturnRef = null;
let recovering = false;
let chatLog = [], chatId = null, attach = null, lastFile = null;

// ---------- helpers ----------
function showToast(msg, kind) {
  const t = $("toast"); t.textContent = msg;
  t.classList.toggle("err", kind === "err" || /could not|couldn't|failed|error|try again|wrong|expired|no connection/i.test(msg));
  t.classList.add("show");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), 3500);
}
const skel = () => '<div class="practice-card"><div class="sk" style="width:85%"></div><div class="sk" style="width:60%"></div><div class="sk" style="height:46px"></div><div class="sk" style="height:46px"></div><div class="sk" style="height:46px"></div><div class="sk" style="height:46px"></div></div>';
function pwScore(p) {
  if (p.length < 6) return 0;
  let s = 0;
  if (p.length >= 8) s++;
  if (/[a-z]/.test(p) && /[A-Z]/.test(p)) s++;
  if (/\d/.test(p)) s++;
  if (/[^A-Za-z0-9]/.test(p)) s++;
  return s;
}
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch (_) { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch (_) {} },
  del: (k) => { try { localStorage.removeItem(k); } catch (_) {} },
};
// Did the person arrive from an email link? (password reset, confirmation)
const urlParams = new URLSearchParams(location.hash.replace(/^#/, "") + "&" + location.search.replace(/^\?/, ""));
const urlAuthError = urlParams.get("error_description") || "";
recovering = urlParams.get("type") === "recovery" ||
  ((urlParams.has("access_token") || urlParams.has("code") || urlParams.has("token_hash")) && Date.now() - Number(store.get("studia_reset_sent") || 0) < 3600000);

function friendlyAuth(err) {
  const m = String(err?.message || err || "").toLowerCase();
  if (m.includes("invalid login")) return "Wrong email or password.";
  if (m.includes("not confirmed")) return "Please confirm your email first. Check your inbox and spam folder.";
  if (m.includes("rate limit")) return "Too many emails sent. Please wait a few minutes and try again.";
  if (m.includes("already registered") || m.includes("already been registered")) return "That email already has an account. Try signing in.";
  if (m.includes("at least 6") || m.includes("password should")) return "Password must be at least 6 characters.";
  if (m.includes("fetch") || m.includes("network")) return "Connection problem. Check your internet.";
  return err?.message || "Something went wrong. Try again.";
}
function setAuthMsg(msg, ok) { const el = $("authMsg"); el.textContent = msg || ""; el.style.color = ok ? "var(--green)" : "var(--red)"; }
async function sessionExpired() {
  await sb.auth.signOut(); lastUid = undefined; currentUser = null;
  setAuthMsg("Your session expired. Please sign in again."); handleSession();
}
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const note = (text, color) => `<div style="text-align:center;padding:40px;color:${color || "var(--ink-3)"}">${text}</div>`;
const fmtD = (s) => new Date(s).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

// ---------- rich text: markdown + maths, sanitised ----------
const MATH_RE = /\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|\$(?=[^\s$])[^$\n]*?[^\s$]\$(?!\d)/g;
function md(t) {
  const math = [];
  const keep = String(t).replace(MATH_RE, (m) => { math.push(m); return "@@M" + (math.length - 1) + "@@"; });
  let html;
  if (window.marked && window.DOMPurify) html = DOMPurify.sanitize(marked.parse(keep, { breaks: true, gfm: true }));
  else html = esc(keep).replace(/\n/g, "<br>");
  return html.replace(/@@M(\d+)@@/g, (_, i) => {
    const m = math[i]; let expr = m, display = false;
    if (m.startsWith("$$")) { expr = m.slice(2, -2); display = true; }
    else if (m.startsWith("\\[")) { expr = m.slice(2, -2); display = true; }
    else if (m.startsWith("\\(")) expr = m.slice(2, -2);
    else expr = m.slice(1, -1);
    return `<span class="mx" data-d="${display ? 1 : 0}" data-m="${esc(expr)}">${esc(m)}</span>`;
  });
}
let katexP = null;
function loadKatex() {
  if (window.katex) return Promise.resolve(true);
  if (katexP) return katexP;
  const base = "https://cdn.jsdelivr.net/npm/katex@0.16.9/dist/";
  katexP = new Promise((res) => {
    const l = document.createElement("link"); l.rel = "stylesheet"; l.href = base + "katex.min.css"; document.head.appendChild(l);
    const s = document.createElement("script"); s.src = base + "katex.min.js"; s.onload = () => res(true); s.onerror = () => { katexP = null; res(false); };
    document.head.appendChild(s);
  });
  return katexP;
}
function renderMath(el) {
  if (!el) return;
  const nodes = el.querySelectorAll(".mx:not(.done)");
  if (!nodes.length) return;
  loadKatex().then((ok) => {
    if (!ok) return;
    nodes.forEach((n) => { try { katex.render(n.dataset.m, n, { displayMode: n.dataset.d === "1", throwOnError: false }); n.classList.add("done"); } catch (_) {} });
  });
}
const rich = (el, text) => { el.innerHTML = md(text); el.classList.add("rich"); renderMath(el); };

async function readSSE(res, onToken) {
  const reader = res.body.getReader(), decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n"); buffer = lines.pop() || "";
    for (const line of lines) {
      if (!line.startsWith("data: ")) continue;
      const payload = line.slice(6).trim();
      if (payload === "[DONE]") continue;
      try { const tok = JSON.parse(payload).choices?.[0]?.delta?.content; if (tok) onToken(tok); } catch (_) {}
    }
  }
}

// ---------- in-page dialogs ----------
function dialog({ title, message, ok = "OK", cancel = "Cancel", danger = false, input = null }) {
  return new Promise((resolve) => {
    const box = $("dlg"), inp = $("dlgInput");
    $("dlgTitle").textContent = title || ""; $("dlgMsg").textContent = message || "";
    $("dlgOk").textContent = ok; $("dlgCancel").textContent = cancel;
    $("dlgOk").className = "btn " + (danger ? "btn-danger" : "btn-primary");
    inp.classList.toggle("hidden", !input);
    if (input) { inp.value = input.value || ""; inp.placeholder = input.placeholder || ""; }
    box.classList.remove("hidden"); setTimeout(() => (input ? inp : $("dlgOk")).focus(), 50);
    const done = (v) => { box.classList.add("hidden"); $("dlgOk").onclick = $("dlgCancel").onclick = inp.onkeydown = box.onkeydown = null; resolve(v); };
    $("dlgOk").onclick = () => done(input ? inp.value : true);
    $("dlgCancel").onclick = () => done(input ? null : false);
    box.onkeydown = (e) => { if (e.key === "Escape") $("dlgCancel").click(); else if (e.key === "Enter" && input) $("dlgOk").click(); };
  });
}
const askConfirm = (title, message, ok, danger) => dialog({ title, message, ok, danger });
const askText = (title, message, value, placeholder, ok, danger) => dialog({ title, message, ok, danger, input: { value, placeholder } });

// ---------- auth ----------
$("switchMode").addEventListener("click", () => {
  mode = mode === "signin" ? "signup" : "signin";
  $("authTitle").textContent = mode === "signin" ? "Welcome back" : "Create account";
  $("authSubmit").textContent = mode === "signin" ? "Sign in" : "Sign up";
  $("password").autocomplete = mode === "signin" ? "current-password" : "new-password"; setAuthMsg("");
  $("confirmField").classList.toggle("hidden", mode === "signin"); $("pwMeterBox").classList.toggle("hidden", mode === "signin");
  $("confirmPassword").required = mode === "signup"; $("resendBtn").classList.add("hidden");
  $("switchText").textContent = mode === "signin" ? "New here?" : "Have an account?";
  $("switchMode").textContent = mode === "signin" ? "Create account" : "Sign in";
});

$("authForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = $("email").value.trim(), pass = $("password").value;
  setAuthMsg(""); $("resendBtn").classList.add("hidden");
  if (mode === "signup") {
    if (pass !== $("confirmPassword").value) return setAuthMsg("The two passwords don't match.");
    if (pwScore(pass) < 2) return setAuthMsg("Choose a stronger password: 8 or more characters, with letters and numbers.");
  }
  const btn = $("authSubmit"); btn.disabled = true;
  btn.innerHTML = `<span class="spin"></span>${mode === "signin" ? "Signing in…" : "Creating account…"}`;
  try {
    if (mode === "signup") {
      const { data, error } = await sb.auth.signUp({ email, password: pass, options: { emailRedirectTo: location.origin + location.pathname } });
      if (error) throw error;
      if (!data.session) { setAuthMsg("Account created! We sent a confirmation link to your email. Open it, then sign in. Check your spam folder too.", true); $("resendBtn").classList.remove("hidden"); }
    } else {
      const { error } = await sb.auth.signInWithPassword({ email, password: pass });
      if (error) throw error;
    }
  } catch (err) {
    let msg = friendlyAuth(err);
    // Accounts created with Google have no password: say so instead of "Wrong email or password".
    if (mode === "signin" && /invalid login/i.test(err?.message || "")) {
      const { data: hint } = await sb.rpc("login_hint", { p_email: email });
      if (hint?.google_only) msg = "This email is registered with Google. Tap “Continue with Google” to sign in, or use “Forgot password?” to create a password.";
    }
    setAuthMsg(msg);
    if (/not confirmed/i.test(err?.message || "")) $("resendBtn").classList.remove("hidden");
  }
  btn.disabled = false; btn.textContent = mode === "signin" ? "Sign in" : "Sign up";
});

sb.auth.onAuthStateChange((event, session) => {
  const u = session?.user ?? null;
  currentUser = u;
  if (event === "PASSWORD_RECOVERY") { recovering = true; showReset(); return; }
  if (event === "TOKEN_REFRESHED" || event === "USER_UPDATED") return;
  if ((u?.id ?? null) === lastUid) return;
  lastUid = u?.id ?? null;
  setTimeout(handleSession, 0);
});

async function handleSession() {
  const show = (a, p) => {
    $("authScreen").classList.toggle("hidden", !a);
    $("appScreen").classList.toggle("hidden", !p);
    $("resetScreen").classList.add("hidden");
    $("errorScreen").classList.add("hidden");
  };
  if (recovering) { showReset(); return; }
  if (!currentUser) { show(true, false); return; }

  const { data, error } = await sb.from("profiles").select("*").eq("id", currentUser.id).single();
  if (error && /jwt|token|401/i.test((error.message || "") + (error.code || ""))) { sessionExpired(); return; }
  if (error && error.code !== "PGRST116") { showError(); return; }
  profile = error || !data ? { study_topic: null } : data;

  show(false, true);
  $("tabAdmin").classList.toggle("hidden", !profile.is_admin);
  refreshPlan(); syncPracticeHeader();
  loadHome(); refreshUsage(); initChat(); restoreTab(); loadPayments();
  if (pendingReturnRef) { const r = pendingReturnRef; pendingReturnRef = null; checkPayment(r); }
}

$("logoutBtn").addEventListener("click", async () => {
  if (!(await askConfirm("Log out?", hasUnsaved() ? "You have unsaved text. Log out anyway?" : "You will need to sign in again.", "Log out"))) return;
  await sb.auth.signOut(); location.reload();
});

// ---------- tabs ----------
document.querySelectorAll(".tab[data-tab]").forEach((tab) => {
  tab.addEventListener("click", () => {
    const name = tab.dataset.tab;
    const cur = document.querySelector(".tab.active")?.dataset.tab;
    if (cur === "settings" && name !== "settings" && settingsDirty()) {
      askConfirm("Leave without saving?", "You have unsaved changes in Settings.", "Leave", true).then((ok) => { if (ok) { revertSettings(); tab.click(); } });
      return;
    }
    if (!fromPop && history.state?.tab !== name) history.pushState({ tab: name }, "");
    fromPop = false; store.set("studia_tab", name);
    setTimeout(() => ($("panel-" + name).scrollTop = 0), 0);
    document.querySelectorAll(".tab").forEach((t) => t.classList.remove("active"));
    tab.classList.add("active");
    document.querySelectorAll(".panel").forEach((p) => p.classList.add("hidden"));
    $("panel-" + name).classList.remove("hidden");
    if (name === "home") loadHome();
    if (name === "practice") { syncPracticeHeader(); if (!profile.study_topic || practiceLoadedFor !== profile.study_topic) loadPractice(); }
    if (name === "chat") { loadChatList(); chatBody.scrollTop = chatBody.scrollHeight; }
  });
});
const goTab = (name) => document.querySelector(`.tab[data-tab="${name}"]`).click();

// ---------- chat: composer ----------
const input = $("input"), sendBtn = $("send"), chatBody = $("chatBody");
const updateSend = () => { sendBtn.disabled = sending || (!input.value.trim() && !attach); };
input.addEventListener("input", () => {
  input.style.height = "auto"; input.style.height = Math.min(input.scrollHeight, 140) + "px";
  updateSend();
  const n = input.value.length; $("charCount").textContent = `${n}/2000`; $("charCount").classList.toggle("hidden", n < 1500);
});
input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !/iphone|ipad|android/i.test(navigator.userAgent)) { e.preventDefault(); if (!sendBtn.disabled) sendChat(); }
});
input.addEventListener("focus", () => setTimeout(() => (chatBody.scrollTop = chatBody.scrollHeight), 300));
sendBtn.addEventListener("click", () => sendChat());

// ---------- chat: attachments (photo, PDF, text) ----------
const PDFJS = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174";
const loadScript = (src) => new Promise((res, rej) => { const s = document.createElement("script"); s.src = src; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
function compressImage(file) {
  return new Promise((res, rej) => {
    const u = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const max = 1280, s = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas"); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(u); res(c.toDataURL("image/jpeg", 0.8));
    };
    img.onerror = () => { URL.revokeObjectURL(u); rej(new Error("image")); };
    img.src = u;
  });
}
async function pdfText(file) {
  if (!window.pdfjsLib) { await loadScript(PDFJS + "/pdf.min.js"); pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS + "/pdf.worker.min.js"; }
  const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
  let out = "";
  for (let i = 1; i <= Math.min(pdf.numPages, 20) && out.length < 12000; i++) {
    const c = await (await pdf.getPage(i)).getTextContent();
    out += c.items.map((x) => x.str).join(" ") + "\n";
  }
  return out.slice(0, 12000);
}
function showAttach() {
  const chip = $("attachChip"); chip.replaceChildren();
  if (!attach) { chip.classList.add("hidden"); return; }
  if (attach.thumb) { const im = mk("img"); im.src = attach.thumb; im.alt = ""; chip.appendChild(im); } else chip.appendChild(mk("div", "", "📎"));
  const x = mk("button", "", "✕"); x.setAttribute("aria-label", "Remove attachment"); x.onclick = clearAttach;
  chip.append(mk("span", "", attach.name), x); chip.classList.remove("hidden");
}
function clearAttach() { attach = null; $("fileIn").value = ""; showAttach(); updateSend(); }
async function handleFile(f) {
  if (!f) return;
  if (f.size > 10 * 1024 * 1024) return showToast("That file is too big. The maximum is 10 MB.", "err");
  const name = f.name.slice(0, 60);
  try {
    if (f.type.startsWith("image/")) { const url = await compressImage(f); attach = { name, images: [url], thumb: url, text: "" }; }
    else if (f.type === "application/pdf" || /\.pdf$/i.test(name)) {
      showToast("Reading your PDF…");
      const t = await pdfText(f);
      if (t.trim().length < 20) return showToast("This PDF has no readable text (it may be scanned). Take a photo of the page instead.", "err");
      attach = { name, images: [], text: t };
    } else if (f.type.startsWith("text/") || /\.(txt|md|csv)$/i.test(name)) attach = { name, images: [], text: (await f.text()).slice(0, 12000) };
    else return showToast("Unsupported file. Use a photo, a PDF or a text file.", "err");
  } catch (_) { return showToast("Could not read that file. Try a JPG or PNG photo.", "err"); }
  showAttach(); updateSend(); input.focus();
}
$("attach").onclick = () => $("fileIn").click();
$("fileIn").onchange = (e) => handleFile(e.target.files[0]);

// ---------- chat: messages ----------
const STARTERS = ["Explain photosynthesis simply", "Help me solve a quadratic equation", "Give me tips to pass JAMB", "Make me a study plan for this week"];
function welcomeEl() {
  return mk("div", "msg ai", "Hi! I'm your AI tutor. Ask me anything: homework, exam questions, explanations or study tips. You can also attach a photo of a question.");
}
function makeMsg(role, raw, t, extra) {
  const div = mk("div", "msg " + role), body = mk("span");
  if (role === "ai") rich(body, raw);
  else {
    if (extra?.thumb) { const im = mk("img", "thumb"); im.src = extra.thumb; im.alt = "Attached photo"; div.appendChild(im); }
    if (extra?.name && !extra?.thumb) div.appendChild(mk("div", "file-tag", "📎 " + extra.name));
    body.textContent = raw;
  }
  div.append(body, mk("div", "ts", new Date(t || Date.now()).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })));
  div._body = body; return div;
}
function addRegen(div) {
  const b = mk("button", "copy regen", "↻ Regenerate");
  b.onclick = () => {
    if (sending) return;
    if (chatLog.at(-1)?.role === "ai") chatLog.pop();
    const u = chatLog.at(-1); if (!u || u.role !== "user") return;
    div.remove(); sendChat(u.text, { regen: true });
  };
  div.appendChild(b);
}
function addRetry(div, text) {
  const b = mk("button", "btn btn-ghost retry", "Retry"); b.style.cssText = "margin-top:10px;padding:10px";
  b.onclick = () => { if (sending) return; div.remove(); sendChat(text, { regen: true }); };
  div.appendChild(b);
}
function addCopy(div, raw) {
  const b = mk("button", "copy", "Copy");
  b.onclick = async () => { try { await navigator.clipboard.writeText(raw); b.textContent = "Copied"; setTimeout(() => (b.textContent = "Copy"), 1500); } catch (_) { showToast("Could not copy."); } };
  div.appendChild(b);
}
function addUpgradeBtn(div) { const b = mk("button", "btn btn-primary", "Upgrade to Pro"); b.style.cssText = "margin-top:10px;padding:10px"; b.onclick = () => goTab("upgrade"); div.appendChild(b); }

function renderChat() {
  chatBody.replaceChildren(welcomeEl());
  chatLog.forEach((m) => { const d = makeMsg(m.role, m.text, m.t); if (m.role === "ai") addCopy(d, m.text); chatBody.appendChild(d); });
  if (chatLog.at(-1)?.role === "ai") addRegen(chatBody.lastElementChild);
  $("starters").classList.toggle("hidden", chatLog.length > 0);
  chatBody.scrollTop = chatBody.scrollHeight;
}
function newChatState() { chatLog = []; chatId = null; lastFile = null; store.del("studia_chat_" + currentUser?.id); clearAttach(); renderChat(); markActive(); }

// ---------- chat: saved history ----------
const side = $("chatSide");
const openSide = () => { side.classList.add("open"); $("sideScrim").classList.remove("hidden"); };
const closeSide = () => { side.classList.remove("open"); $("sideScrim").classList.add("hidden"); };
$("openHistory").onclick = () => { loadChatList(); openSide(); };
$("closeHistory").onclick = closeSide; $("sideScrim").onclick = closeSide;

function markActive() { document.querySelectorAll(".chat-item").forEach((e) => e.classList.toggle("active", e.dataset.id === chatId)); }
async function loadChatList() {
  const list = $("chatList");
  const { data, error } = await sb.from("chats").select("id,title,updated_at").order("updated_at", { ascending: false }).limit(50);
  if (error) { list.replaceChildren(mk("p", "hint", "Could not load history. Pull down to retry.")); list.firstChild.style.padding = "12px"; return; }
  if (!data.length) { const p = mk("p", "hint", "Your conversations will be saved here."); p.style.padding = "12px"; list.replaceChildren(p); return; }
  list.replaceChildren(...data.map((c) => {
    const row = mk("div", "chat-item"); row.dataset.id = c.id;
    const open = mk("button", "ct"); open.append(c.title || "New chat", Object.assign(mk("small"), { textContent: fmtD(c.updated_at) }));
    open.onclick = () => openChat(c.id);
    const del = mk("button", "del", "🗑"); del.setAttribute("aria-label", "Delete chat"); del.onclick = () => deleteChat(c.id);
    row.append(open, del); return row;
  }));
  markActive();
}
async function openChat(id) {
  if (sending) return;
  const { data, error } = await sb.from("chat_messages").select("role,content,created_at").eq("chat_id", id).order("id").limit(200);
  if (error) return showToast("Could not open that chat. Try again.", "err");
  chatLog = data.map((m) => ({ role: m.role === "assistant" ? "ai" : "user", text: m.content, t: Date.parse(m.created_at) }));
  chatId = id; lastFile = null; clearAttach(); store.set("studia_chat_" + currentUser.id, id);
  renderChat(); markActive(); closeSide();
}
async function deleteChat(id) {
  if (!(await askConfirm("Delete this chat?", "This conversation will be removed from your history.", "Delete", true))) return;
  const { error } = await sb.from("chats").delete().eq("id", id);
  if (error) return showToast("Could not delete. Try again.", "err");
  if (id === chatId) newChatState();
  loadChatList();
}
async function initChat() {
  chatLog = []; chatId = null; renderChat(); loadChatList();
  const last = store.get("studia_chat_" + currentUser.id);
  if (last) await openChat(last);
}
async function ensureChat(firstText) {
  if (chatId) return chatId;
  const { data, error } = await sb.from("chats").insert({ user_id: currentUser.id, title: firstText.replace(/\s+/g, " ").slice(0, 48) || "New chat" }).select("id").single();
  if (error || !data) return null;
  chatId = data.id; store.set("studia_chat_" + currentUser.id, chatId); sb.rpc("prune_chats").then(() => {}, () => {});
  return chatId;
}
async function persist(role, content) {
  if (!chatId) return;
  await sb.from("chat_messages").insert({ chat_id: chatId, user_id: currentUser.id, role, content: content.slice(0, 20000) });
  await sb.from("chats").update({ updated_at: new Date().toISOString() }).eq("id", chatId);
}
async function dropLastAi() {
  if (!chatId) return;
  const { data } = await sb.from("chat_messages").select("id").eq("chat_id", chatId).eq("role", "assistant").order("id", { ascending: false }).limit(1);
  if (data?.[0]) await sb.from("chat_messages").delete().eq("id", data[0].id);
}
$("newChat").onclick = async () => {
  if (sending) return;
  if (!chatLog.length) return closeSide();
  newChatState(); closeSide(); loadChatList();
};
STARTERS.forEach((s) => { const b = mk("button", "pick", s); b.type = "button"; b.onclick = () => sendChat(s); $("starters").appendChild(b); });
$("stopChat").onclick = () => abortCtl?.abort();
chatBody.addEventListener("scroll", () => $("jumpDown").classList.toggle("hidden", chatBody.scrollHeight - chatBody.scrollTop - chatBody.clientHeight < 140));
$("jumpDown").onclick = () => (chatBody.scrollTop = chatBody.scrollHeight);

// ---------- chat: sending ----------
async function sendChat(textOverride, opts) {
  const regen = !!opts?.regen;
  let text = (typeof textOverride === "string" ? textOverride : input.value).trim();
  if (!text && attach && !regen) text = "Please explain this and help me understand it.";
  if (!text || sending) return;
  sending = true; sendBtn.disabled = true; $("stopChat").classList.remove("hidden");
  document.querySelectorAll(".regen, .retry").forEach((b) => b.remove());
  const sentAttach = regen ? null : attach;
  let userEl = null;
  if (!regen) {
    input.value = ""; input.style.height = "auto"; $("charCount").classList.add("hidden");
    userEl = makeMsg("user", text, Date.now(), sentAttach ? { thumb: sentAttach.thumb, name: sentAttach.name } : null);
    chatBody.appendChild(userEl); chatLog.push({ role: "user", text, t: Date.now() });
    clearAttach();
  }
  $("starters").classList.add("hidden");
  const bubble = makeMsg("ai", ""); bubble._body.innerHTML = '<span class="dots"><i></i><i></i><i></i></span>';
  chatBody.appendChild(bubble); chatBody.scrollTop = chatBody.scrollHeight;
  const near = () => chatBody.scrollHeight - chatBody.scrollTop - chatBody.clientHeight < 140;
  let raw = "", failed = false, limited = false, netFail = false, pend = false;
  const undoSend = () => { bubble.remove(); userEl?.remove(); if (!regen && chatLog.at(-1)?.role === "user") chatLog.pop(); if (!regen) { input.value = text; attach = sentAttach; showAttach(); input.dispatchEvent(new Event("input")); } };
  abortCtl = new AbortController();
  try {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) { undoSend(); netFail = true; sessionExpired(); return; }
    const body = {
      message: text,
      history: chatLog.slice(0, -1).slice(-12).map((m) => ({ role: m.role === "ai" ? "assistant" : "user", content: m.text })),
    };
    if (sentAttach) { body.images = sentAttach.images; body.file_text = sentAttach.text; body.file_name = sentAttach.name; lastFile = sentAttach.text ? { name: sentAttach.name, text: sentAttach.text } : lastFile; }
    else if (lastFile) body.file_ctx = lastFile.text;
    const res = await fetch(CHAT_URL, { method: "POST", signal: abortCtl.signal, headers: { Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (res.status === 401) { undoSend(); netFail = true; sessionExpired(); return; }
    if (res.status === 429) {
      const j = await res.json().catch(() => ({}));
      raw = j.kind === "upload" ? "You have used all your photo and file uploads for today. You can still ask text questions." : "You have used all your questions for today.";
      limited = true; bubble._body.textContent = raw; return;
    }
    if (!res.ok) { raw = `The AI is busy or something went wrong on our side (error ${res.status}). Please try again in a moment.`; failed = true; bubble._body.textContent = raw; return; }
    const paint = () => { pend = false; const stick = near(); bubble._body.innerHTML = md(raw); if (stick) chatBody.scrollTop = chatBody.scrollHeight; };
    await readSSE(res, (tok) => { raw += tok; if (!pend) { pend = true; requestAnimationFrame(paint); } });
    if (!raw) { raw = "No answer came back. Please try again."; failed = true; bubble._body.textContent = raw; }
    else rich(bubble._body, raw);
  } catch (err) {
    if (err.name === "AbortError") { raw = raw ? raw + "\n\n(stopped)" : "(stopped)"; rich(bubble._body, raw); }
    else if (!regen) { netFail = true; undoSend(); console.error(err); showToast("Could not reach the AI server. Your message is still in the box."); }
    else { raw = "Connection problem. Check your internet and try again."; failed = true; bubble._body.textContent = raw; }
  } finally {
    if (raw && !netFail) {
      if (!failed && !limited) {
        chatLog.push({ role: "ai", text: raw, t: Date.now() }); addCopy(bubble, raw); addRegen(bubble);
        (async () => {
          if (!(await ensureChat(chatLog.find((m) => m.role === "user")?.text || text))) return;
          if (regen) await dropLastAi(); else await persist("user", text + (sentAttach ? `\n📎 ${sentAttach.name}` : ""));
          await persist("assistant", raw); loadChatList();
        })();
      }
      if (failed) addRetry(bubble, text);
      if (limited) { addUpgradeBtn(bubble); if (!regen) { chatLog.pop(); } }
    }
    sending = false; abortCtl = null; $("stopChat").classList.add("hidden"); updateSend();
    if (!("ontouchstart" in window)) input.focus();
    refreshUsage();
  }
}

// ---------- practice: subject picker ----------
let mySubjects = [];
const SUGGESTED = ["JAMB English", "JAMB Mathematics", "JAMB Physics", "JAMB Chemistry", "JAMB Biology", "WAEC Mathematics", "WAEC English", "Economics", "Government", "Literature in English", "Computer Science", "Accounting"];
function syncPracticeHeader() {
  $("practiceTopic").textContent = profile?.study_topic ? "Subject: " + profile.study_topic : "No subject chosen yet";
}
async function setSubject(topic, goal) {
  topic = (topic || "").trim().slice(0, 80);
  if (topic.length < 2) { showToast("Enter a subject (at least 2 letters)."); return false; }
  const { error } = await sb.from("profiles").update({ study_topic: topic, study_goal: goal }).eq("id", currentUser.id);
  if (error) { showToast("Could not save: " + error.message); return false; }
  profile.study_topic = topic; profile.study_goal = goal; practiceLoadedFor = null;
  syncPracticeHeader(); loadHome();
  return true;
}
function showSubjectPicker() {
  practiceLoadedFor = null; syncPracticeHeader(); refreshStats();
  const card = mk("div", "practice-card");
  card.appendChild(mk("h2", "", "What do you want to practice?"));
  const p = mk("p", "", "Type any subject, course or topic, or tap one below. You can change it any time."); p.style.cssText = "color:var(--ink-3);font-size:14px;margin:6px 0 14px";
  const field = mk("div", "field"), inp = mk("input"); inp.id = "subjectInput"; inp.maxLength = 80; inp.placeholder = "e.g. JAMB Physics, Organic Chemistry"; inp.setAttribute("aria-label", "Subject");
  field.appendChild(inp);
  const gfield = mk("div", "field"), gl = mk("label", "", "Goal"), gsel = mk("select"); gl.htmlFor = "subjectGoal"; gsel.id = "subjectGoal";
  ["Exam Prep", "University Course", "Self Learning"].forEach((g) => { const o = mk("option", "", g); o.value = g; gsel.appendChild(o); });
  gsel.value = profile?.study_goal || "Exam Prep"; gfield.append(gl, gsel);
  const go = mk("button", "btn btn-primary", "Start practicing"); go.disabled = true;
  const start = async (topic) => { go.disabled = true; if (await setSubject(topic, gsel.value)) loadPractice(); else go.disabled = inp.value.trim().length < 2; };
  inp.oninput = () => { go.disabled = inp.value.trim().length < 2; };
  inp.onkeydown = (e) => { if (e.key === "Enter" && !go.disabled) start(inp.value); };
  go.onclick = () => start(inp.value);
  const chips = mk("div", "chips"); chips.style.margin = "4px 0 16px";
  const seen = new Set(mySubjects.map((x) => x.toLowerCase()));
  [...mySubjects, ...SUGGESTED.filter((x) => !seen.has(x.toLowerCase()))].forEach((sbj) => {
    const b = mk("button", "pick", sbj); b.type = "button"; b.onclick = () => start(sbj); chips.appendChild(b);
  });
  card.append(p, field, gfield, go, mk("div", "cap", "Or tap a subject"), chips);
  if (profile?.study_topic) { const keep = mk("button", "btn btn-ghost", "Keep practicing " + profile.study_topic); keep.onclick = loadPractice; card.appendChild(keep); }
  $("practiceBody").replaceChildren(card);
  if (!("ontouchstart" in window)) inp.focus();
}

// ---------- practice ----------
async function refreshStats() {
  if (!profile?.study_topic) { $("statAttempted").textContent = "0"; $("statCorrect").textContent = "0"; $("statAccuracy").textContent = "—"; $("reviewMistakes").textContent = "Review mistakes"; return; }
  const { data } = await sb.rpc("quiz_stats", { p_topic: profile.study_topic });
  if (!data) return;
  $("statAttempted").textContent = data.attempted; $("statCorrect").textContent = data.correct;
  $("statAccuracy").textContent = data.attempted > 0 ? Math.round((data.correct / data.attempted) * 100) + "%" : "—";
  $("reviewMistakes").textContent = data.mistakes ? `Review mistakes (${data.mistakes})` : "Review mistakes";
}
const limitCard = () => note("You have used all your practice questions for today.<br><button class='btn btn-primary' style='margin-top:10px' onclick=\"goTab('upgrade')\">Upgrade to Pro</button>", "var(--ink-2)");

async function loadPractice() {
  if (!profile.study_topic) return showSubjectPicker();
  if (practiceBusy) return;
  practiceBusy = true; practiceLoadedFor = profile.study_topic;
  const container = $("practiceBody"); container.innerHTML = skel(); refreshStats();
  try {
    const { data: open, error } = await sb.rpc("open_quiz", { p_topic: profile.study_topic });
    if (error) throw error;
    if (open?.limit) container.innerHTML = limitCard();
    else if (open) renderPractice(open);
    else { container.innerHTML = skel() + note("Writing your question…"); await generatePracticeQuestion(); }
  } catch (err) {
    container.innerHTML = note("Failed to load.<br><button class='btn btn-primary' style='margin-top:10px' onclick='loadPractice()'>Try Again</button>", "var(--red)");
  } finally { practiceBusy = false; }
}
async function generatePracticeQuestion() {
  const container = $("practiceBody");
  try {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) { sessionExpired(); return; }
    const res = await fetch(CHAT_URL, { method: "POST", headers: { Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" }, body: JSON.stringify({ kind: "quiz", exam: profile.study_topic, subject: profile.study_goal }) });
    if (res.status === 401) { sessionExpired(); return; }
    if (res.status === 429) { container.innerHTML = limitCard(); refreshUsage(); return; }
    const out = await res.json().catch(() => null);
    if (!res.ok || !out?.quiz) throw new Error("generate_failed");
    renderPractice(out.quiz);
  } catch (_) {
    container.innerHTML = note("Could not write a question right now.<br><button class='btn btn-primary' style='margin-top:10px' onclick='loadPractice()'>Try Again</button>", "var(--red)");
  }
}
$("reviewMistakes").onclick = async () => {
  if (!profile.study_topic) return showToast("Choose a subject first.");
  if (practiceBusy) return;
  practiceBusy = true; $("practiceBody").innerHTML = skel();
  const { data, error } = await sb.rpc("next_mistake", { p_topic: profile.study_topic });
  practiceBusy = false;
  if (error) { showToast("Could not load your mistakes. Try again.", "err"); return loadPractice(); }
  if (!data) { showToast("No mistakes to review. Nice work!"); return loadPractice(); }
  renderPractice(data);
};

function renderPractice(q) {
  refreshUsage();
  const container = $("practiceBody"); container.innerHTML = "";
  const card = mk("div", "practice-card"), qText = mk("div", "practice-question"), optsDiv = mk("div", "practice-options");
  rich(qText, q.question);
  const skip = mk("button", "btn btn-ghost", "Skip this question"); skip.style.cssText = "margin-top:14px;padding:10px";

  Object.entries(q.options).sort(([a], [b]) => a.localeCompare(b)).forEach(([key, val]) => {
    const btn = mk("button", "p-opt"); btn.dataset.key = key;
    const txt = mk("span"); rich(txt, String(val));
    btn.append(mk("span", "letter", key), txt);
    btn.addEventListener("click", async () => {
      const all = optsDiv.querySelectorAll(".p-opt"); all.forEach((o) => (o.disabled = true));
      const { data, error } = await sb.rpc("answer_quiz", { p_id: q.id, p_choice: key });
      if (error || !data) { all.forEach((o) => (o.disabled = false)); showToast("Could not save your answer. Try again."); return; }
      if (data.is_correct) btn.classList.add("correct");
      else { btn.classList.add("wrong"); optsDiv.querySelector(`[data-key="${data.correct_option}"]`)?.classList.add("correct"); }
      const expDiv = mk("div", "practice-explanation"), expP = mk("p"), expBody = mk("span");
      rich(expBody, data.explanation || ""); expP.append(mk("strong", "", "Explanation: "), expBody);
      const nextBtn = mk("button", "btn btn-primary", "Next Question"); nextBtn.style.marginTop = "16px"; nextBtn.id = "nextQ"; nextBtn.onclick = loadPractice;
      expDiv.append(expP, nextBtn); skip.remove(); card.appendChild(expDiv); expDiv.scrollIntoView({ behavior: "smooth", block: "nearest" });
      refreshStats(); sb.rpc("record_study").then(loadHome);
    });
    optsDiv.appendChild(btn);
  });
  skip.onclick = async () => {
    skip.disabled = true;
    const { error } = await sb.rpc("skip_quiz", { p_id: q.id });
    if (error) { skip.disabled = false; return showToast("Could not skip. Try again."); }
    showToast("Question skipped. Here is another one."); loadPractice();
  };
  card.append(qText, optsDiv, skip); container.appendChild(card);
}

// ---------- payment ----------
async function startPayment(kind) {
  if (payBusy) return;
  payBusy = true; document.body.classList.add("paying");
  try {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) { payBusy = false; document.body.classList.remove("paying"); return sessionExpired(); }
    const res = await fetch(PAYSTACK_INIT_URL, {
      method: "POST", headers: { Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ plan: kind, callback_url: location.origin + location.pathname }),
    });
    const out = await res.json().catch(() => null);
    if (!res.ok || !out?.authorization_url) throw new Error(out?.error || ("server " + res.status));
    store.set("studia_ref", out.reference || ""); location.assign(out.authorization_url);
  } catch (e) {
    payBusy = false; document.body.classList.remove("paying"); showToast("Could not start the payment (" + (e?.message || "error") + "). Try again.", "err");
  }
}
window.addEventListener("pageshow", (e) => { if (e.persisted) { payBusy = false; document.body.classList.remove("paying"); googleReset(); } });

const closePay = () => $("payResult").classList.add("hidden");
function showPay(state, ref, out) {
  const S = {
    checking: ["⏳", "Confirming your payment…", "Please keep this page open. This only takes a moment.", null, null],
    success: ["✅", "You're Pro!", out?.expires_at ? `Pro is active until ${new Date(out.expires_at).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })}.` : "Pro is now active.", ["Continue", () => { closePay(); goTab("home"); }], null],
    pending: ["⏳", "Payment still processing", "Your bank has not confirmed it yet. This can take a few minutes.", ["Check again", () => checkPayment(ref)], ["Close", closePay]],
    failed: ["❌", "Payment didn't go through", `If money left your account, email ${SUPPORT_EMAIL} and quote the reference below. Otherwise you can try again.`, ["Back to plans", () => { closePay(); goTab("upgrade"); }], ["Close", closePay]],
    error: ["⚠️", "Couldn't confirm yet", "We couldn't reach the server. Check your connection.", ["Try again", () => checkPayment(ref)], ["Close", closePay]],
  }[state];
  $("payIcon").textContent = S[0]; $("payTitle").textContent = S[1]; $("payMsg").textContent = S[2];
  $("payRef").textContent = ref ? "Reference: " + ref + " (tap to copy)" : "";
  [["payPrimary", S[3]], ["paySecondary", S[4]]].forEach(([id, a]) => { const b = $(id); b.classList.toggle("hidden", !a); if (a) { b.textContent = a[0]; b.onclick = a[1]; } });
  $("payResult").classList.remove("hidden");
}
async function checkPayment(ref) {
  showPay("checking", ref);
  let out = null;
  try {
    const { data: { session } } = await sb.auth.getSession();
    const res = await fetch(VERIFY_URL, { method: "POST", headers: { Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" }, body: JSON.stringify({ reference: ref }) });
    out = await res.json().catch(() => null);
  } catch (_) {}
  if (!out || !out.status || out.status === "error") return showPay("error", ref);
  if (out.status === "success") { store.del("studia_ref"); await refreshPlan(); refreshUsage(); loadHome(); loadPayments(); return showPay("success", ref, out); }
  showPay(out.status === "pending" ? "pending" : "failed", ref);
}
async function loadPayments() {
  const { data } = await sb.rpc("my_payments");
  const rows = data || [];
  $("payCard").classList.toggle("hidden", !rows.length);
  $("payHistory").replaceChildren(...rows.map((p) => {
    const r = mk("div", "rrow"); r.style.cssText = "display:flex;justify-content:space-between;align-items:center;gap:8px;padding:10px 0;font-size:13.5px";
    const left = mk("div"); left.style.minWidth = "0";
    const ref = mk("div", "", p.reference); ref.style.cssText = "font-size:12px;color:var(--ink-3);word-break:break-all";
    left.append(mk("div", "", `₦${(p.amount / 100).toLocaleString()} · ${fmtD(p.created_at)}`), ref);
    const c = mk("button", "pick", "Copy");
    c.onclick = async () => { try { await navigator.clipboard.writeText(p.reference); showToast("Reference copied."); } catch (_) { showToast("Could not copy."); } };
    r.append(left, c); return r;
  }));
}
(function detectReturn() {
  const params = new URLSearchParams(window.location.search);
  const ref = params.get("reference") || params.get("trxref");
  if (!ref) return;
  window.history.replaceState({}, "", window.location.pathname);
  store.set("studia_ref", ref); pendingReturnRef = ref;
})();

async function refreshPlan() {
  if (!currentUser) return;
  const { data } = await sb.from("profiles").select("plan,expires_at").eq("id", currentUser.id).single();
  const isPro = data?.plan === "pro" && (!data.expires_at || new Date(data.expires_at) > new Date());
  $("planChip").textContent = isPro ? "Pro" : "Free"; $("planChip").classList.toggle("free", !isPro);
  $("planCardFree").classList.toggle("featured", !isPro); $("btnFree").style.display = isPro ? "none" : "block";
  $("planCardPro").classList.toggle("featured", isPro);
  $("btnPro").textContent = isPro ? "Current Plan" : "Upgrade to Pro"; $("btnPro").disabled = isPro;
  $("btnPro").style.background = isPro ? "var(--line)" : ""; $("btnPro").style.color = isPro ? "var(--ink-2)" : "";
  const info = $("proInfo");
  if (isPro && data.expires_at) {
    const days = Math.max(0, Math.ceil((new Date(data.expires_at) - new Date()) / 86400000));
    info.textContent = `Pro active until ${fmtD(data.expires_at)} (${days} day${days === 1 ? "" : "s"} left)`; info.classList.remove("hidden");
  } else if (isPro) { info.textContent = "Pro is active."; info.classList.remove("hidden"); } else info.classList.add("hidden");
  return isPro;
}

// ---------- Google sign-in ----------
// The button is always visible. If Google is not switched on in Supabase, we explain it instead of hiding the button.
const googleHtml = $("googleBtn").innerHTML;
function googleReset() { const b = $("googleBtn"); b.disabled = false; b.innerHTML = googleHtml; }
$("googleBtn").onclick = async () => {
  setAuthMsg("");
  const btn = $("googleBtn"); btn.disabled = true; btn.innerHTML = '<span class="spin" style="border-color:rgba(0,0,0,.2);border-top-color:#4f46e5"></span>Opening Google…';
  const { data, error } = await sb.auth.signInWithOAuth({ provider: "google", options: { redirectTo: location.origin + location.pathname, skipBrowserRedirect: true } });
  if (error || !data?.url) {
    googleReset();
    const m = String(error?.message || "");
    return setAuthMsg(/not enabled|unsupported provider/i.test(m) ? "Google sign-in is not switched on yet. Please use email for now." : error ? friendlyAuth(error) : "Could not start Google sign-in. Try again.");
  }
  location.assign(data.url); setTimeout(googleReset, 15000);
};

// ---------- home, streak, subjects, settings ----------
const DAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

async function loadHome() {
  const email = currentUser?.email || "";
  $("accountEmail").textContent = email;
  $("homeTopic").textContent = profile.study_topic ? `Practicing: ${profile.study_topic}` : "Ask the AI anything, or pick a subject in Practice.";
  const nm = email.split("@")[0], gname = currentUser?.user_metadata?.full_name || currentUser?.user_metadata?.name;
  $("homeName").textContent = gname ? gname.split(" ")[0] : (nm ? nm.charAt(0).toUpperCase() + nm.slice(1) : "Student");

  const [hs, db] = await Promise.all([sb.rpc("home_stats"), sb.rpc("dashboard")]);
  const home = hs.data, d = db.data;
  if (d?.name) $("homeName").textContent = d.name;
  savedName = d?.name || ""; $("settingsName").value = savedName;
  if (!home) return;

  const streak = home.streak ?? 0, topics = home.topics || [];
  mySubjects = topics.map((t) => t.topic).filter(Boolean).slice(0, 8);
  $("streakNum").textContent = streak;
  const att = topics.reduce((a, t) => a + t.attempted, 0), cor = topics.reduce((a, t) => a + t.correct, 0);
  $("homeAnswered").textContent = att; $("homeCorrect").textContent = cor;
  $("homeAcc").textContent = att ? Math.round((cor / att) * 100) + "%" : "—";
  $("homePractice").textContent = att ? "Continue practice" : "Start practicing";
  $("welcomeCard").classList.toggle("hidden", att > 0);

  const same = (t) => t.topic.toLowerCase() === (profile.study_topic || "").toLowerCase();
  const openSubject = async (t) => { if (same(t) || (await setSubject(t.topic, profile.study_goal || "Self Learning"))) goTab("practice"); };
  const list = $("topicList"); list.replaceChildren();
  if (!topics.length) list.appendChild(mk("p", "hint", "Answer a few practice questions and your strengths and weak spots will show up here."));
  topics.forEach((t) => {
    const pct = Math.round((t.correct / t.attempted) * 100), weak = t.attempted >= 3 && pct < 60;
    const row = mk("div"); row.style.margin = "14px 0";
    const head = mk("div"); head.style.cssText = "display:flex;justify-content:space-between;gap:8px;font-size:14px;margin-bottom:6px";
    const score = mk("span", "", `${t.correct}/${t.attempted} · ${pct}%`); score.style.color = "var(--ink-3)";
    head.append(mk("strong", "", t.topic), score);
    const bar = mk("div", "bar" + (weak ? " weak" : "")), fill = mk("i"); fill.style.width = pct + "%"; bar.appendChild(fill);
    row.append(head, bar);
    if (weak) { const w = mk("p", "", `You need more practice in ${t.topic}.`); w.style.cssText = "color:var(--red);font-size:13px;margin-top:6px"; row.appendChild(w); }
    const go = mk("button", "btn btn-ghost", (same(t) ? "Practice " : "Study ") + t.topic);
    go.style.cssText = "margin-top:8px;padding:10px"; go.onclick = () => openSubject(t); row.appendChild(go); list.appendChild(row);
  });
  if (d) renderDashboard(d, topics, streak, openSubject);
}

function renderDashboard(d, topics, streak, openSubject) {
  const goal = d.daily_goal || 3, today = d.today || 0;
  $("ringArc").style.strokeDashoffset = 213.6 * (1 - Math.min(1, today / goal));
  $("ringNum").textContent = today;
  $("ringText").textContent = today >= goal ? "Goal reached! 🎉" : `of ${goal} today`;
  document.querySelectorAll("#goalPick .pick").forEach((b) => b.classList.toggle("sel", Number(b.dataset.g) === goal));
  $("streakBig").textContent = streak;
  $("streakHint").textContent = today >= goal ? "Streak safe for today"
    : (!streak && d.prev_streak > 0) ? `Your ${d.prev_streak}-day streak ended. No worries, today is a fresh start. Answer ${goal - today} to begin again.`
    : `Answer ${goal - today} more today to ${streak ? "keep it" : "start one"}`;

  const week = d.week || [], max = Math.max(goal, ...week.map((w) => w.n), 1);
  let svg = '<svg viewBox="0 0 280 120" width="100%" role="img" aria-label="Questions answered in the last 7 days">';
  week.forEach((w, i) => {
    const x = 8 + i * 38, h = w.n ? Math.max(3, Math.round((w.n / max) * 70)) : 2, y = 88 - h, isToday = i === week.length - 1;
    svg += `<rect x="${x}" y="${y}" width="28" height="${h}" rx="6" style="fill:${w.n ? (isToday ? "var(--brand)" : "#a5b4fc") : "var(--line)"}"/>`;
    svg += `<text x="${x + 14}" y="${y - 6}" text-anchor="middle" font-size="11" font-weight="700" style="fill:var(--ink-2)">${w.n || ""}</text>`;
    svg += `<text x="${x + 14}" y="108" text-anchor="middle" font-size="10" style="fill:var(--ink-3)">${DAY[new Date(w.d + "T00:00:00").getDay()]}</text>`;
  });
  $("weekChart").innerHTML = svg + "</svg>";

  const tw = d.this_week || { attempted: 0, correct: 0 }, lw = d.last_week || { attempted: 0, correct: 0 };
  const acc = (x) => Math.round((x.correct / x.attempted) * 100);
  $("weekTrend").textContent = tw.attempted >= 3 && lw.attempted >= 3
    ? (acc(tw) > acc(lw) ? `You're improving: accuracy is up ${acc(tw) - acc(lw)}% on last week.` : acc(tw) < acc(lw) ? `Accuracy is down ${acc(lw) - acc(tw)}% on last week. A little revision will help.` : "Accuracy is steady compared with last week.")
    : "Answer a few more questions to see your weekly trend.";

  const cand = topics.filter((t) => t.attempted >= 3).sort((a, b) => a.correct / a.attempted - b.correct / b.attempted)[0];
  $("focusCard").classList.toggle("hidden", !cand);
  if (cand) {
    $("focusText").textContent = `${cand.topic}: ${Math.round((cand.correct / cand.attempted) * 100)}% correct. This is your weakest subject right now.`;
    $("focusBtn").textContent = "Practice " + cand.topic; $("focusBtn").onclick = () => openSubject(cand);
  }

  const totA = d.total_answered || 0, totC = d.total_correct || 0;
  const BADGES = [["🌱", "First steps", "10 answers", totA >= 10], ["💯", "Century", "100 correct", totC >= 100], ["🔥", "On fire", "7-day streak", streak >= 7],
    ["🏆", "Month master", "30-day streak", streak >= 30], ["🎯", "Sharp", "80% on 20+", totA >= 20 && totC / totA >= 0.8], ["🧭", "Explorer", "3 subjects", (d.topic_count || 0) >= 3]];
  $("badgeBox").replaceChildren(...BADGES.map(([ic, name, req, on]) => {
    const e = mk("div", "bdg" + (on ? "" : " off")), i = mk("div", "", ic); i.style.fontSize = "26px";
    e.append(i, mk("strong", "", name), mk("div", "", on ? "Earned" : req)); return e;
  }));

  const rl = $("recentList"); rl.replaceChildren();
  if (!(d.recent || []).length) rl.appendChild(mk("p", "hint", "Your answered questions will appear here."));
  (d.recent || []).forEach((r) => {
    const row = mk("div", "rrow"), head = mk("button", "rhead"), det = mk("div", "rdet hidden");
    const q = mk("span", "rq"); q.textContent = r.question;
    head.append(mk("span", r.is_correct ? "ok" : "no", r.is_correct ? "✓" : "✗"), q);
    const ex = mk("div"); rich(ex, r.explanation || "");
    det.append(mk("div", "", `Subject: ${r.topic}`), mk("div", "", `You chose ${r.chosen_option}. Correct answer: ${r.correct_option}.`), ex);
    head.onclick = () => det.classList.toggle("hidden"); row.append(head, det); rl.appendChild(row);
  });

  $("homePlan").textContent = d.pro ? "Pro" + (d.expires_at ? " · active until " + fmtD(d.expires_at) : "") : "Free plan";
  $("homeUpgrade").classList.toggle("hidden", !!d.pro);
  const left = d.pro && d.expires_at ? Math.ceil((new Date(d.expires_at) - new Date()) / 86400000) : null;
  $("expiryCard").classList.toggle("hidden", !(left !== null && left <= 5));
  if (left !== null && left <= 5) $("expiryText").textContent = left <= 0 ? "Your Pro plan ends today." : `Your Pro plan ends in ${left} day${left === 1 ? "" : "s"}.`;
}

$("expiryBtn").onclick = () => goTab("upgrade");
$("homePractice").onclick = () => goTab("practice");
$("homeChat").onclick = () => goTab("chat");
$("homeUpgrade").onclick = () => goTab("upgrade");
$("settingsLogout").onclick = () => $("logoutBtn").click();
$("deleteAccount").onclick = async () => {
  const typed = await askText("Delete your account?", "This permanently deletes your account, progress, chats and history. Payments already made are not refunded. Type DELETE to confirm.", "", "Type DELETE", "Delete account", true);
  if (typed === null) return;
  if (typed.trim().toUpperCase() !== "DELETE") return showToast("Account not deleted. You need to type DELETE.");
  const btn = $("deleteAccount"); btn.disabled = true; btn.textContent = "Deleting…";
  try {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) { sessionExpired(); return; }
    const res = await fetch(DELETE_ACCOUNT_URL, { method: "POST", headers: { Authorization: `Bearer ${session.access_token}` } });
    if (!res.ok) { let m = ""; try { m = (await res.json()).detail || ""; } catch (_) {} throw new Error(res.status === 404 ? "the delete-account function is not deployed yet." : (m || `server error (${res.status}).`)); }
    await sb.auth.signOut(); store.set("studia_flash", "Your account has been deleted."); location.reload();
  } catch (err) {
    showToast("Could not delete your account: " + (/failed to fetch|networkerror/i.test(err.message) ? "could not reach the server. Check your connection." : err.message), "err");
  } finally { btn.disabled = false; btn.textContent = "Delete account"; }
};
$("clearChats").onclick = async () => {
  if (!(await askConfirm("Delete all chats?", "Your whole chat history will be removed. This cannot be undone.", "Delete all", true))) return;
  const { error } = await sb.from("chats").delete().eq("user_id", currentUser.id);
  if (error) return showToast("Could not delete your chats. Try again.", "err");
  newChatState(); loadChatList(); showToast("Chat history deleted.");
};

// ---------- navigation, usage ----------
window.addEventListener("popstate", (e) => {
  const btn = document.querySelector(`.tab[data-tab="${e.state?.tab || "home"}"]`);
  if (btn && !$("appScreen").classList.contains("hidden")) { fromPop = true; btn.click(); }
});
history.replaceState({ tab: "home" }, "");
function restoreTab() { const t = store.get("studia_tab"); if (["chat", "settings", "upgrade"].includes(t)) goTab(t); }

async function refreshUsage() {
  const { data } = await sb.rpc("usage_today");
  if (!data) return;
  const q = Math.max(0, data.quiz_limit - data.quiz_used), c = Math.max(0, data.chat_limit - data.chat_used), u = Math.max(0, data.upload_limit - data.upload_used);
  $("usagePractice").textContent = `${q} of ${data.quiz_limit} practice questions left today${q === 0 ? " · resets at midnight" : ""}`;
  $("usageChat").textContent = `${c} of ${data.chat_limit} AI questions left today${c === 0 ? " · resets at midnight" : ""}`;
  $("usagePractice").style.color = q === 0 ? "var(--red)" : ""; $("usageChat").style.color = c === 0 ? "var(--red)" : "";
  $("homeUsageP").textContent = $("usagePractice").textContent; $("homeUsageC").textContent = $("usageChat").textContent;
  $("homeUsageU").textContent = `${u} of ${data.upload_limit} photo/file uploads left today`;
}

document.addEventListener("keydown", (e) => {
  if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || "")) return;
  if ($("panel-practice").classList.contains("hidden") || e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key.toUpperCase();
  if (k.length === 1 && "ABCD".includes(k)) document.querySelector(`#practiceBody .p-opt[data-key="${k}"]:not(:disabled)`)?.click();
  else if (e.key === "Enter") $("nextQ")?.click();
});
["planChip", "streakChip"].forEach((id) => { $(id).style.cursor = "pointer"; });
$("planChip").onclick = () => goTab("upgrade");
$("streakChip").onclick = () => { const n = parseInt($("streakNum").textContent, 10) || 0; showToast(n ? `🔥 ${n}-day streak! Reach your daily goal tomorrow to keep it going.` : "Reach your daily goal to start a streak."); };

// ---------- account extras ----------
$("togglePw").onclick = () => { const p = $("password"), show = p.type === "password"; p.type = $("confirmPassword").type = show ? "text" : "password"; $("togglePw").textContent = show ? "Hide password" : "Show password"; };
$("forgotPw").onclick = async () => {
  const email = $("email").value.trim();
  if (!email) return setAuthMsg("Type your email above first, then tap Forgot password.");
  store.set("studia_reset_sent", String(Date.now()));
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
  setAuthMsg(error ? friendlyAuth(error) : "Reset link sent. Check your email and spam folder.", !error);
};
function showReset() { ["authScreen", "appScreen"].forEach((i) => $(i).classList.add("hidden")); $("resetScreen").classList.remove("hidden"); }
$("resetSubmit").onclick = async () => {
  const p = $("newPassword").value;
  if (p.length < 6) { $("resetMsg").textContent = "Password must be at least 6 characters."; return; }
  $("resetSubmit").disabled = true;
  const { error } = await sb.auth.updateUser({ password: p });
  $("resetSubmit").disabled = false;
  if (error) { $("resetMsg").textContent = friendlyAuth(error); return; }
  recovering = false; store.del("studia_reset_sent"); history.replaceState({ tab: "home" }, "", location.pathname);
  $("resetScreen").classList.add("hidden"); showToast("Password updated."); handleSession();
};
$("helpLink").href = HELP_URL || "mailto:" + SUPPORT_EMAIL;
$("termsLink").href = TERMS_URL;
$("privacyLink").href = PRIVACY_URL;

const syncOffline = () => $("offline").classList.toggle("hidden", navigator.onLine);
window.addEventListener("online", syncOffline); window.addEventListener("offline", syncOffline); syncOffline();
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvt = e; $("installBtn").classList.remove("hidden"); });
$("installBtn").onclick = async () => { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice; installEvt = null; $("installBtn").classList.add("hidden"); };
if (/iphone|ipad/i.test(navigator.userAgent) && !navigator.standalone) $("iosHint").classList.remove("hidden");
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});

// ---------- error reporting ----------
let lastErrMsg = "", lastErrAt = 0;
function reportError(msg, ctx) {
  if (!currentUser || !msg || msg === "Script error.") return;
  const now = Date.now();
  if (msg === lastErrMsg && now - lastErrAt < 30000) return;
  lastErrMsg = msg; lastErrAt = now;
  sb.rpc("log_error", { p_message: String(msg).slice(0, 500), p_context: `${ctx || ""} | v${APP_VERSION} | ${(navigator.userAgent || "").slice(0, 120)}` }).then(() => {}, () => {});
}
window.addEventListener("error", (e) => reportError(e.message, (e.filename || "").split("/").pop() + ":" + e.lineno));
window.addEventListener("unhandledrejection", (e) => reportError((e.reason && e.reason.message) || String(e.reason), "promise"));

// ---------- reset progress, small touches ----------
async function resetProgress(all) {
  if (!all && !profile.study_topic) return showToast("Choose a subject first.");
  const msg = all ? "Reset ALL your practice progress? Your scores for every subject will be cleared. This cannot be undone." : `Reset your practice progress for ${profile.study_topic}? Your scores for this subject will be cleared. This cannot be undone.`;
  if (!(await askConfirm("Reset progress?", msg, "Reset", true))) return;
  const { error } = await sb.rpc("reset_practice", { p_topic: all ? null : profile.study_topic });
  if (error) return showToast("Could not reset: " + (error.message || "try again"));
  practiceLoadedFor = null;
  $("statAttempted").textContent = "0"; $("statCorrect").textContent = "0"; $("statAccuracy").textContent = "—";
  const box = mk("div", "practice-card"); box.style.textAlign = "center";
  const p = mk("p", "", "Progress cleared. Ready for a fresh start."); p.style.marginBottom = "14px";
  const go = mk("button", "btn btn-primary", "Start practicing"); go.onclick = loadPractice;
  box.append(p, go); $("practiceBody").replaceChildren(box); loadHome(); refreshStats(); showToast("Progress reset.");
}
$("resetPractice").onclick = () => resetProgress(false);
$("resetAll").onclick = () => resetProgress(true);
$("changeSubject").onclick = () => showSubjectPicker();
$("editName").onclick = async () => {
  const n = await askText("Your name", "What should we call you?", $("homeName").textContent, "Your name", "Save");
  const name = (n || "").trim().slice(0, 40); if (!name) return;
  const { error } = await sb.rpc("set_profile_prefs", { p_name: name });
  if (error) return showToast("Could not save your name."); loadHome();
};
$("goalPick").onclick = async (e) => {
  const b = e.target.closest("button"); if (!b) return;
  const { error } = await sb.rpc("set_profile_prefs", { p_goal: Number(b.dataset.g) });
  if (error) return showToast("Could not save your goal.");
  showToast(`Daily goal set to ${b.dataset.g} questions.`); loadHome();
};
$("appVersion").textContent = APP_VERSION;
{ const f = store.get("studia_flash"); if (f) { store.del("studia_flash"); setTimeout(() => showToast(f), 600); } }

function settingsDirty() {
  if (!profile) return false;
  return $("settingsName").value.trim() !== savedName || !!$("newPass").value || !!$("newPass2").value;
}
function hasUnsaved() { return input.value.trim().length > 0 || settingsDirty(); }
const revertSettings = () => { $("settingsName").value = savedName; $("newPass").value = ""; $("newPass2").value = ""; };
window.addEventListener("beforeunload", (e) => { if (!$("appScreen").classList.contains("hidden") && hasUnsaved()) { e.preventDefault(); e.returnValue = ""; } });

$("password").addEventListener("input", () => {
  const v = $("password").value, s = pwScore(v);
  const L = ["Too weak", "Weak", "Fair", "Good", "Strong"], C = ["#ef4444", "#ef4444", "#f59e0b", "#10b981", "#10b981"];
  $("pwBar").style.width = s * 25 + "%"; $("pwBar").style.background = C[s]; $("pwLabel").textContent = v ? "Password strength: " + L[s] : "";
});
$("resendBtn").onclick = async () => {
  const email = $("email").value.trim();
  if (!email) return setAuthMsg("Type your email above first.");
  const { error } = await sb.auth.resend({ type: "signup", email, options: { emailRedirectTo: location.origin + location.pathname } });
  setAuthMsg(error ? friendlyAuth(error) : "Confirmation email sent. Check your inbox and spam folder.", !error);
};
$("saveName").onclick = async () => {
  const name = $("settingsName").value.trim().slice(0, 40);
  if (!name) return showToast("Type a name first.");
  const { error } = await sb.rpc("set_profile_prefs", { p_name: name });
  if (error) return showToast("Could not save your name. Try again.");
  showToast("Name saved."); loadHome();
};
$("savePass").onclick = async () => {
  const a = $("newPass").value, b = $("newPass2").value;
  if (a.length < 6) return showToast("Password must be at least 6 characters.", "err");
  if (a !== b) return showToast("The two passwords don't match.", "err");
  const { error } = await sb.auth.updateUser({ password: a });
  if (error) return showToast(friendlyAuth(error), "err");
  $("newPass").value = ""; $("newPass2").value = ""; showToast("Password changed.");
};
$("checkSub").onclick = async () => {
  const ref = store.get("studia_ref") || ((await askText("Check my payment", "Enter the payment reference from your Paystack receipt or email.", "", "Payment reference", "Check")) || "").trim();
  if (ref) checkPayment(ref);
};
$("payRef").onclick = async () => {
  const m = $("payRef").textContent.match(/Reference: (\S+)/);
  if (m) { try { await navigator.clipboard.writeText(m[1]); showToast("Reference copied."); } catch (_) { showToast("Could not copy."); } }
};
function showError() { ["authScreen", "appScreen", "resetScreen"].forEach((i) => $(i).classList.add("hidden")); $("errorScreen").classList.remove("hidden"); }
$("errorRetry").onclick = () => { $("errorScreen").classList.add("hidden"); handleSession(); };

if (window.visualViewport && window.innerWidth < 700) {
  const fit = () => { document.body.style.height = window.visualViewport.height + "px"; };
  window.visualViewport.addEventListener("resize", fit); fit();
}
if (navigator.maxTouchPoints > 0 && Math.min(screen.width, screen.height) < 600 && window.innerWidth > 700 && !store.get("studia_desktop_ok")) {
  const b = mk("div", "desktop-banner", "Your browser is showing the laptop version. Tap the ⋮ menu and untick “Desktop site” to see Studia as a phone app. ");
  const x = mk("button", "", "Hide"); x.style.cssText = "margin-left:8px;font-weight:700;text-decoration:underline";
  x.onclick = () => { store.set("studia_desktop_ok", "1"); b.remove(); }; b.appendChild(x); document.body.appendChild(b);
}

if (urlAuthError) {
  setAuthMsg(/expired|invalid|already|used/i.test(urlAuthError) ? "That email link has expired or was already used. Please request a new one." : urlAuthError.replace(/\+/g, " "));
  history.replaceState({ tab: "home" }, "", location.pathname);
}

window.__studiaLoaded = true; // keep this as the very last line
