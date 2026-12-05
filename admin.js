// Studia admin dashboard. Access is enforced by the database (every admin_* function checks is_admin),
// so editing this file cannot give anyone extra power.
const { createClient } = supabase;
const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const $ = (id) => document.getElementById(id);
const mk = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

const VIEWS = [["overview", "Overview"], ["users", "Users"], ["payments", "Payments"], ["health", "Health"], ["errors", "Errors"], ["log", "Audit log"]];
let view = "overview", query = "", toastTimer;

function toast(msg, err) { const t = $("toast"); t.textContent = msg; t.classList.toggle("err", !!err); t.classList.add("show"); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), 3500); }
function confirmDlg(title, message, ok, danger) {
  return new Promise((res) => {
    $("dlgTitle").textContent = title; $("dlgMsg").textContent = message; $("dlgOk").textContent = ok || "Confirm";
    $("dlgOk").className = "btn " + (danger ? "btn-danger" : "btn-primary"); $("dlg").classList.remove("hidden");
    const done = (v) => { $("dlg").classList.add("hidden"); res(v); };
    $("dlgOk").onclick = () => done(true); $("dlgCancel").onclick = () => done(false);
  });
}
const fmtDate = (s) => (s ? new Date(s).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "never");
const ago = (s) => {
  if (!s) return "never";
  const m = Math.round((Date.now() - new Date(s)) / 60000);
  if (m < 1) return "just now"; if (m < 60) return m + " min ago";
  const h = Math.round(m / 60); if (h < 24) return h + " h ago";
  const d = Math.round(h / 24); return d + (d === 1 ? " day ago" : " days ago");
};
const naira = (k) => "₦" + Math.round((k || 0) / 100).toLocaleString();
const isProNow = (p) => p && p.plan === "pro" && (!p.expires_at || new Date(p.expires_at) > new Date());

async function rpc(body, fn, args) {
  const { data, error } = await sb.rpc(fn, args || {});
  if (error) {
    const c = mk("div", "plan");
    c.append(mk("p", "", `Could not load (${fn}): ${error.message}`), mk("p", "hint", "If a function is missing, run supabase/setup_all.sql in the Supabase SQL editor."));
    body.replaceChildren(c); return null;
  }
  return data;
}
function barSvg(series) {
  const max = Math.max(1, ...series.map((s) => s.n));
  let svg = '<svg viewBox="0 0 300 120" width="100%" role="img">';
  series.forEach((s, i) => {
    const x = 4 + i * 21, h = s.n ? Math.max(3, Math.round((s.n / max) * 70)) : 2, y = 88 - h;
    svg += `<rect x="${x}" y="${y}" width="16" height="${h}" rx="4" style="fill:${s.n ? "var(--brand)" : "var(--line)"}"/>`;
    if (s.n) svg += `<text x="${x + 8}" y="${y - 4}" text-anchor="middle" font-size="9" style="fill:var(--ink-2)">${s.n}</text>`;
    if (i % 2 === 0) svg += `<text x="${x + 8}" y="106" text-anchor="middle" font-size="9" style="fill:var(--ink-3)">${new Date(s.d + "T00:00:00").getDate()}</text>`;
  });
  return svg + "</svg>";
}
const chartCard = (title, series) => { const c = mk("div", "plan"), w = mk("div"); w.innerHTML = barSvg(series || []); c.append(mk("h2", "", title), w); return c; };
function statCard(v, label) {
  const c = mk("div", "admin-card"), l = mk("div", "", label);
  l.style.cssText = "font-size:11px;font-weight:600;color:var(--ink-3);text-transform:uppercase";
  c.append(mk("div", "value", String(v ?? "—")), l); return c;
}
function hrow(icon, title, detail) {
  const r = mk("div", "hrow"), t = mk("div");
  t.append(mk("strong", "", title)); if (detail) t.append(mk("small", "", detail));
  r.append(mk("span", "", icon), t); return r;
}
const stateIcon = (s) => (s === "ok" ? "✅" : s === "warn" ? "⚠️" : "❌");

function render() {
  $("adminNav").replaceChildren(...VIEWS.map(([k, l]) => { const b = mk("button", "pick" + (k === view ? " sel" : ""), l); b.onclick = () => { view = k; render(); }; return b; }));
  const body = $("adminBody"); body.replaceChildren(mk("p", "hint", "Loading…"));
  ({ overview, users, payments, health, errors, log })[view](body);
}

async function overview(body) {
  const d = await rpc(body, "admin_overview"); if (!d) return;
  const g = mk("div", "admin-stats");
  g.append(statCard(d.users, "Users"), statCard(d.new_today, "New today"), statCard(d.new_7d, "New, 7 days"), statCard(d.new_30d, "New, 30 days"),
    statCard(d.active_today, "Active today"), statCard(d.active_7d, "Active, 7 days"), statCard(d.pro, "Pro users"), statCard(d.pro_expiring_7d, "Pro ending in 7 days"),
    statCard(naira(d.revenue_kobo), "Revenue"), statCard(d.payments, "Payments"), statCard(d.quizzes, "Questions written"), statCard(d.answered, "Answered"),
    statCard(d.answered ? Math.round((d.correct / d.answered) * 100) + "%" : "—", "Accuracy"), statCard(d.errors_24h, "Errors, 24h"));
  const top = mk("div", "plan"); top.appendChild(mk("h2", "", "Most practiced subjects"));
  if (!(d.top_subjects || []).length) top.appendChild(mk("p", "hint", "No practice yet."));
  (d.top_subjects || []).forEach((t) => top.appendChild(hrow("📚", t.topic, `${t.n} questions`)));
  const note = mk("p", "hint", "“Active” means answered at least one practice question. Chat messages are not counted here.");
  body.replaceChildren(g, chartCard("Sign-ups, last 14 days", d.signups_14d), chartCard("Questions answered, last 14 days", d.answers_14d), top, note);
}

async function users(body) {
  const search = mk("input", "admin-search"); search.placeholder = "Search email, name or subject"; search.value = query;
  const info = mk("p", "hint"), list = mk("div"), more = mk("button", "btn btn-ghost", "Load more"); more.style.marginTop = "10px";
  body.replaceChildren(search, info, list, more);
  let offset = 0, timer;
  const load = async (reset) => {
    if (reset) { offset = 0; list.replaceChildren(); }
    const d = await rpc(list, "admin_users", { p_search: search.value, p_limit: 25, p_offset: offset }); if (!d) return;
    d.rows.forEach((u) => list.appendChild(userRow(u))); offset += d.rows.length;
    info.textContent = `${d.total} user${d.total === 1 ? "" : "s"}`; more.classList.toggle("hidden", offset >= d.total);
  };
  search.oninput = () => { query = search.value; clearTimeout(timer); timer = setTimeout(() => load(true), 350); };
  more.onclick = () => load(false); load(true);
}
function userRow(u) {
  const row = mk("button", "plan sm"); row.style.cssText = "display:block;width:100%;text-align:left;margin-bottom:10px";
  const top = mk("div"); top.style.cssText = "display:flex;justify-content:space-between;gap:8px;font-weight:700";
  top.append(mk("span", "", u.display_name || u.email || "(no email)"), mk("span", "chip" + (u.pro ? "" : " free"), u.pro ? "Pro" : "Free"));
  const sub = mk("div", "", [u.display_name ? u.email : null, u.provider, `${u.answered} answered`, `🔥${u.streak ?? 0}`, "seen " + ago(u.last_sign_in_at)].filter(Boolean).join(" · "));
  sub.style.cssText = "font-size:12.5px;color:var(--ink-3);margin-top:4px;word-break:break-all"; row.append(top, sub);
  row.onclick = () => userDetail(u.id); return row;
}
async function userDetail(id) {
  const body = $("adminBody"); body.replaceChildren(mk("p", "hint", "Loading…"));
  const d = await rpc(body, "admin_user_detail", { p_user: id }); if (!d) return;
  const u = d.user || {}, p = d.profile || {}, use = d.usage || {}, pro = isProNow(p);
  const back = mk("button", "pick", "← All users"); back.style.marginBottom = "12px"; back.onclick = () => { view = "users"; render(); };
  const info = mk("div", "plan"); info.appendChild(mk("h2", "", u.email || "User"));
  [["Name", p.display_name], ["User ID", u.id], ["Signed up", fmtDate(u.created_at)], ["Last sign-in", fmtDate(u.last_sign_in_at)], ["Login method", u.provider],
   ["Email confirmed", u.confirmed ? "yes" : "no"],
   ["Plan", pro ? "Pro" + (p.expires_at ? " until " + fmtDate(p.expires_at) : " (no end date)") : "Free" + (p.expires_at ? " (expired " + fmtDate(p.expires_at) + ")" : "")],
   ["Subject", [p.study_topic, p.study_goal].filter(Boolean).join(" · ")], ["Streak", `${p.streak_count ?? 0} days, daily goal ${p.daily_goal ?? "—"}`],
   ["Used today", `${use.chat_count ?? 0} chat, ${use.quiz_count ?? 0} practice, ${use.upload_count ?? 0} uploads`], ["Admin", p.is_admin ? "yes" : "no"]]
    .forEach(([k, v]) => info.appendChild(hrow("", k + ": " + (v || "—"))));
  const act = async (title, msg, fn, args, danger) => {
    if (!(await confirmDlg(title, msg, "Confirm", danger))) return;
    const { error } = await sb.rpc(fn, args);
    if (error) return toast("Failed: " + error.message, true);
    toast("Done."); userDetail(id);
  };
  const actions = mk("div", "plan"); actions.appendChild(mk("h2", "", "Actions"));
  const btn = (label, cls, fn) => { const b = mk("button", "btn " + cls, label); b.style.marginTop = "10px"; b.onclick = fn; actions.appendChild(b); };
  btn("Give 30 days of Pro", "btn-primary", () => act("Give 30 days of Pro?", `${u.email} will get 30 more days of Pro.`, "admin_set_pro", { p_user: id, p_days: 30 }));
  btn("Give 365 days of Pro", "btn-ghost", () => act("Give 365 days of Pro?", `${u.email} will get a full year of Pro.`, "admin_set_pro", { p_user: id, p_days: 365 }));
  btn("Remove Pro", "btn-danger", () => act("Remove Pro?", `${u.email} goes back to the Free plan immediately.`, "admin_set_pro", { p_user: id, p_days: 0 }, true));
  btn(p.is_admin ? "Remove admin access" : "Make admin", "btn-ghost", () => act(p.is_admin ? "Remove admin access?" : "Make this user an admin?", p.is_admin ? "They will lose access to this panel." : "They will be able to see every user and change plans.", "admin_set_admin", { p_user: id, p_flag: !p.is_admin }, true));
  const sec = (title, rows, empty) => { const c = mk("div", "plan"); c.appendChild(mk("h2", "", title)); if (!rows.length) c.appendChild(mk("p", "hint", empty)); rows.forEach((r) => c.appendChild(r)); return c; };
  body.replaceChildren(back, info, actions,
    sec("Subjects", (d.subjects || []).map((s) => hrow("📚", s.topic, `${s.correct}/${s.attempted} correct`)), "No practice yet."),
    sec("Payments", (d.payments || []).map((x) => hrow("💳", naira(x.amount), `${fmtDate(x.created_at)} · ${x.reference}`)), "No payments."),
    sec("Recent answers", (d.recent || []).map((r) => hrow(r.is_correct ? "✅" : "❌", r.question, `${r.topic} · chose ${r.chosen_option}, correct ${r.correct_option} · ${ago(r.answered_at)}`)), "No answers yet."),
    sec("Recent errors", (d.errors || []).map((e) => hrow("⚠️", e.message, `${e.context || ""} · ${ago(e.created_at)}`)), "No errors."));
}
async function listView(body, fn, title, empty, map) {
  const d = await rpc(body, fn, { p_limit: 100 }); if (!d) return;
  const c = mk("div", "plan"); c.appendChild(mk("h2", "", title(d)));
  if (!d.length) c.appendChild(mk("p", "hint", empty));
  d.forEach((x) => c.appendChild(map(x))); body.replaceChildren(c);
}
const payments = (b) => listView(b, "admin_payments", (d) => `Payments (${d.length})`, "No payments yet.", (x) => hrow("💳", `${naira(x.amount)} · ${x.email || "deleted user"}`, `${fmtDate(x.created_at)} · ${x.plan || ""} · ${x.reference}`));
const errors = (b) => listView(b, "admin_errors", () => "App errors (last 30 days)", "No errors recorded. 🎉", (e) => hrow("⚠️", e.message, `${e.email || "unknown"} · ${ago(e.created_at)}${e.context ? " · " + e.context : ""}`));
const log = (b) => listView(b, "admin_log", () => "Admin actions", "Nothing yet. Plan and admin changes will appear here.", (a) => hrow("📝", `${a.action.replace(/_/g, " ")}${a.detail ? " (" + a.detail + ")" : ""}`, `${a.admin_email || "?"} → ${a.target_email || "?"} · ${fmtDate(a.created_at)}`));

async function health(body) {
  const d = await rpc(body, "admin_health"); if (!d) return;
  const box = mk("div", "plan"); box.appendChild(mk("h2", "", "System health"));
  const missing = [...d.missing_functions, ...d.missing_columns, ...d.missing_tables];
  box.append(
    hrow("✅", "Database", `Connected · ${(d.db_size_bytes / 1048576).toFixed(1)} MB used`),
    hrow(stateIcon(missing.length ? "bad" : "ok"), "Setup", missing.length ? "Missing: " + missing.join(", ") + ". Run setup_all.sql." : "All functions and tables are present."),
    hrow(stateIcon(d.users_without_profile ? "bad" : "ok"), "Profiles", d.users_without_profile ? `${d.users_without_profile} user(s) have no profile row. The sign-up trigger may be broken.` : "Every user has a profile."),
    hrow(stateIcon(d.errors_24h === 0 ? "ok" : d.errors_24h < 5 ? "warn" : "bad"), "Errors in the last 24 hours", `${d.errors_24h} (see the Errors tab)`),
    hrow("ℹ️", "Never confirmed their email", `${d.unconfirmed_users} user(s). If this is high, check your email (Resend) settings.`),
    hrow("ℹ️", "Last sign-up", ago(d.last_signup)), hrow("ℹ️", "Last answered question", ago(d.last_answer)),
    hrow(stateIcon(d.last_payment ? "ok" : "warn"), "Last payment (shows the Paystack webhook works)", d.last_payment ? ago(d.last_payment) : "No payment yet. Make a test payment to confirm."),
    hrow("ℹ️", "App", `Version ${APP_VERSION} · ${new URL(SUPABASE_URL).host}`));
  const fnBox = mk("div", "plan"); fnBox.appendChild(mk("h2", "", "Edge function (api)"));
  body.replaceChildren(box, fnBox);
  ["api/chat", "api/paystack-init", "api/paystack-verify", "api/delete-account"].forEach(async (name) => {
    const slot = hrow("⏳", name, "Checking…"); fnBox.appendChild(slot);
    let st = "bad", dt = "Not reachable. Deploy it, or check ALLOWED_ORIGIN matches your site.";
    try {
      const res = await fetch(`${SUPABASE_URL}/functions/v1/${name}`, { method: "OPTIONS" });
      if (res.status === 404) dt = "Not deployed (404).";
      else if (res.status < 500) { st = "ok"; dt = "Deployed and reachable."; } else dt = `Server error (${res.status}).`;
    } catch (_) {}
    slot.replaceWith(hrow(stateIcon(st), name, dt));
  });
  fnBox.appendChild(hrow("ℹ️", "api/paystack-webhook", "Cannot be tested from the browser. Its health is the “Last payment” line above."));
}

$("adminLogout").onclick = async () => { await sb.auth.signOut(); location.replace("index.html"); };
$("aOut").onclick = async () => { await sb.auth.signOut(); location.reload(); };
$("aPass").onkeydown = (e) => { if (e.key === "Enter") $("aSignIn").click(); };
$("aSignIn").onclick = async () => {
  const email = $("aEmail").value.trim(), pass = $("aPass").value;
  if (!email || !pass) { $("gateMsg").textContent = "Type your email and password."; return; }
  $("aSignIn").disabled = true; $("gateMsg").textContent = "Signing in…";
  const { error } = await sb.auth.signInWithPassword({ email, password: pass });
  $("aSignIn").disabled = false;
  if (error) { $("gateMsg").textContent = /invalid login/i.test(error.message) ? "Wrong email or password. If you signed up with Google, tap Continue with Google." : error.message; return; }
  init();
};
$("aGoogle").onclick = async () => {
  const { data, error } = await sb.auth.signInWithOAuth({ provider: "google", options: { redirectTo: location.origin + location.pathname, skipBrowserRedirect: true } });
  if (error || !data?.url) { $("gateMsg").textContent = "Google sign-in is not available: " + (error?.message || "try again"); return; }
  location.assign(data.url);
};

async function init() {
  const msg = $("gateMsg");
  ["gateLogin", "gateDenied"].forEach((i) => $(i).classList.add("hidden"));
  const denied = (text, sql) => {
    msg.textContent = ""; $("deniedText").textContent = text;
    $("deniedSql").textContent = sql || ""; $("deniedSql").classList.toggle("hidden", !sql);
    $("gateDenied").classList.remove("hidden");
  };
  const { data: { session } } = await sb.auth.getSession();
  if (!session) { msg.textContent = "Sign in with your admin account."; $("gateLogin").classList.remove("hidden"); return; }
  const { data: p, error } = await sb.from("profiles").select("is_admin").eq("id", session.user.id).maybeSingle();
  if (error) return denied("Could not check your account: " + error.message + ". Run supabase/setup_all.sql in the Supabase SQL Editor, then reload.");
  if (!p?.is_admin) {
    return denied(`You are signed in as ${session.user.email}, but this account is not an admin yet. Run this in the Supabase SQL Editor, then reload this page:`,
      `insert into public.profiles (id, is_admin) select id, true from auth.users where lower(email) = lower('${session.user.email}') on conflict (id) do update set is_admin = true;`);
  }
  $("gate").classList.add("hidden"); $("adminMain").classList.remove("hidden"); render();
}
init();
