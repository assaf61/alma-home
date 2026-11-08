// בית עלמא controller: auth state, hash routing, page rendering, live counters.
// Live mode (signed in) fetches everything from the user's private OneDrive via
// Graph. Not signed in -> a login gate, plus a demo button so the UI can be
// inspected locally without an interactive Microsoft login.
import { initAuth, account, signIn, getToken, configured } from "./auth.js";
import { renderBrief, renderMachineMetrics, loadBriefData, loadSampleData } from "./brief.js";
import { loadThreads, loadThreadsDemo } from "./threads.js";
import { loadCapture, loadCaptureDemo, drainQueue } from "./capture.js";
import { loadQuestions, loadQuestionsDemo, countOpenQuestions, listOpenQuestions } from "./questions.js";
import { loadActions, loadActionsDemo, countWaitingActions, listWaitingActions } from "./actions.js";
import { loadEngineBoard, loadEngineBoardDemo, loadEyesPass, loadEyesPassDemo, loadLoom, loadLoomDemo } from "./engine.js";
import { loadAnswer, loadAnswerDemo, renderHomeQuestions } from "./answer.js";
import { loadAllSources, loadDemoSources, isWeekend } from "./counter.js";
import { listInbox, getDrivePathText, putDrivePathText } from "./graph.js";
import { toast } from "./ui.js";
import { CONFIG } from "./config.js";
import { primeDomains } from "./domains.js";

const pages = {
  home: document.getElementById("page-home"),
  capture: document.getElementById("page-capture"),
  threads: document.getElementById("page-threads"),
  questions: document.getElementById("page-questions"),
  actions: document.getElementById("page-actions"),
  distribute: document.getElementById("page-distribute"),
  engine: document.getElementById("page-engine"),
  answer: document.getElementById("page-answer"),
};

const HS = { questions: "שאלות פתוחות", actions: "ממתין לך", threads: "חוטים" };

// 08/11/2026 (אסף: "מערכת אחת עם שני חלונות, שזה אותו הדבר בדיוק"): החלון "חוטים" הוא
// האפליקציה הזו עצמה, נפתחת עם ?view=capture (קיצור במניפסט, ו-threads.alma01.com מעביר
// לכאן) ומציגה רק את מסך הלכידה. אין לוכד שני: תיקון בלוכד מגיע לשני החלונות יחד.
const CAPTURE_ONLY = new URLSearchParams(location.search).get("view") === "capture";
const BRIEF_SEEN_KEY = "alma-brief-seen";

function mk(tag, cls, txt) { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }

function setAuthChip() {
  const chip = document.getElementById("chip-auth");
  if (account()) { chip.textContent = "מחובר"; chip.classList.add("ok"); }
  else { chip.textContent = "התחבר"; chip.classList.remove("ok"); }
}

function showPage(route) {
  Object.entries(pages).forEach(([k, el]) => el.classList.toggle("active", k === route));
  document.querySelectorAll(".nav-btn").forEach((b) => b.classList.toggle("active", b.dataset.route === route));
  window.scrollTo(0, 0);
}

function loginGate(container, onDemo) {
  container.innerHTML = "";
  const gate = mk("div", "gate");
  const img = mk("img"); img.src = "./alma-enso.jpg"; img.alt = "עלמא"; gate.appendChild(img);
  gate.appendChild(mk("p", "over", "בית עלמא"));
  gate.appendChild(mk("h1", "gate-h1", "ברוך הבא, אסף"));
  gate.appendChild(mk("p", "muted", "התחבר עם חשבון Microsoft שלך כדי לראות את הבריף והחוטים."));
  const login = mk("button", "btn-primary", "התחבר עם Microsoft");
  login.addEventListener("click", () => signIn());
  gate.appendChild(login);
  const demo = mk("button", "btn-ghost", "צפה בהדגמה");
  demo.addEventListener("click", onDemo);
  gate.appendChild(demo);
  if (!configured()) gate.appendChild(mk("p", "err-msg", "אזהרה: clientId לא מוגדר."));
  container.appendChild(gate);
}

async function gotoThreads() { location.hash = "#distribute"; }

// jbwv (ב): on-demand narrative refresh. Writes a flag to OneDrive; the local PC
// watcher runs the brief daemon (~1-3 min, pay-per-use) and writes a fresh body.
// We poll body_built_at and re-render home when it changes. Pure on-press; no
// idle cost. statusCb(msg, done) drives the button label/status text.
function refreshNarrative(statusCb) {
  (async () => {
    const token = await getToken();
    if (!token) { statusCb("התחבר תחילה", true); return; }
    let before = "";
    // 03/10/2026 (שלב 1, חוזה §9): הרענון נגמר כש-generated_at משתנה, לא body_built_at (בסוף-שבוע הגוף לא נבנה מחדש ולכן "הרענון תקוע").
    try { const d0 = await loadBriefData(token); before = (d0 && d0.generated_at) || ""; } catch { /* ignore */ }
    try {
      const nonce = Date.now() + "-" + Math.random().toString(36).slice(2);
      await putDrivePathText(token, CONFIG.refreshFlagPath,
        JSON.stringify({ requested_at: new Date().toISOString(), nonce }));
    } catch { statusCb("שגיאה בשליחת הבקשה — נסה שוב", true); return; }
    statusCb("מרענן נרטיב… (עד ~2-3 דק')", false);
    const start = Date.now();
    const timer = setInterval(async () => {
      if (Date.now() - start > 5 * 60 * 1000) { clearInterval(timer); statusCb("⚠ לא הגיע גוף חדש אחרי 5 דקות - הרענון כנראה נתקע. אמור לפייבל: 'הרענון תקוע'", true); return; }
      let d = null;
      try { d = await loadBriefData(token); } catch { /* keep polling */ }
      if (d && d.generated_at && d.generated_at !== before) {
        clearInterval(timer);
        // 25/10/2026 (ספח 9 של שלב 1): generated_at זז גם כשרק הבנייה הקלה הצליחה. אותו סימון כמו חותמת-הגוף בבריף.
        const partial = (d.display_stale === true || d.display_stale === false) ? d.display_stale === true : d.body_stale === true;
        statusCb(partial ? "⚠ רוענן חלקית · הנתונים חדשים, הגוף לא נבנה מחדש" : "רוענן ✓", true);
        renderHome();
      }
    }, 15000);
  })();
}

// ---------- phoe: landing-page counter strip + bottom-nav badges + new-brief dot ----------
function statusStrip() {
  const s = mk("div", "home-status");
  ["questions", "actions", "threads"].forEach((r) => {
    const chip = mk("button", "hs-chip"); chip.type = "button"; chip.dataset.r = r;
    chip.appendChild(mk("span", "hs-n", "·"));
    chip.appendChild(mk("span", "hs-l", HS[r]));
    chip.addEventListener("click", () => { location.hash = "#distribute"; });
    s.appendChild(chip);
  });
  return s;
}

function setBadge(route, n) {
  const btn = document.querySelector(`.nav-btn[data-route="${route}"]`);
  if (!btn) return;
  let b = btn.querySelector(".nav-badge");
  if (!b) { b = mk("span", "nav-badge"); btn.appendChild(b); }
  if (n > 0) { b.textContent = n > 99 ? "99+" : String(n); b.hidden = false; }
  else { b.hidden = true; }
}

function paintCounts(c) {
  if (!c) return;
  setBadge("answer", c.questions || 0);   // שלב 2 (§6.7): תג N = stop+today, על הכפתור השלישי "שאלות אליך"
  document.querySelectorAll(".home-status .hs-chip").forEach((chip) => {
    const n = c[chip.dataset.r];
    const el = chip.querySelector(".hs-n");
    if (el) el.textContent = (n == null ? "·" : String(n));
    chip.classList.toggle("zero", n === 0);
  });
  const home = document.querySelector('.nav-btn[data-route="home"]');
  if (home) {
    let d = home.querySelector(".nav-dot");
    if (!d) { d = mk("span", "nav-dot"); home.appendChild(d); }
    d.hidden = !c.briefNew;
  }

  // budget alert (your-control model 30/06): blink a chip in the header on EVERY
  // tab at 80% / when credit is out, so you catch it and top up before the body
  // freezes. Click jumps home to the full banner. Hidden again once back under 80%.
  const chips = document.querySelector(".strip .chips");
  if (chips) {
    let bchip = document.getElementById("chip-budget");
    if (c.creditLow || c.budgetWarn) {
      if (!bchip) {
        bchip = mk("span", "chip budget"); bchip.id = "chip-budget";
        bchip.addEventListener("click", () => { location.hash = "#home"; });
        chips.insertBefore(bchip, chips.firstChild);
      }
      bchip.className = "chip budget " + (c.creditLow ? "out" : "warn");
      bchip.textContent = c.creditLow ? "⚠ קרדיט אזל" : ("⚠ תקציב " + (c.budgetPct != null ? c.budgetPct + "%" : "80%"));
      bchip.hidden = false;
    } else if (bchip) {
      bchip.hidden = true;
    }

    // ו-2 (16/08, ROADMAP#ו-2 / open-items#vav-2-watcher-comprehension): מדד-תנועה לצד מדד-הדופק.
    // "עודכן HH:MM" לבד מוכיח שרענון-הספירות רץ (כל 45 דק' / במעבר-דף) - לא שמשהו בפועל השתנה.
    // חתימת-הספירות נשמרת ומושווית; קפוא לאורך ימים למרות דופק טרי הוא בדיוק תבנית סמטה-102.
    let pchip = document.getElementById("chip-pulse");
    if (!pchip) { pchip = mk("span", "chip pulse"); pchip.id = "chip-pulse"; chips.appendChild(pchip); }
    const now = new Date();
    const sig = JSON.stringify({ q: c.questions, a: c.actions, t: c.threads, bn: c.briefNew });
    let changeAt = localStorage.getItem("almaHomeMoveAt");
    if (localStorage.getItem("almaHomeMoveSig") !== sig) {
      localStorage.setItem("almaHomeMoveSig", sig);
      changeAt = now.toISOString();
      localStorage.setItem("almaHomeMoveAt", changeAt);
    }
    const ageMin = changeAt ? Math.round((now - new Date(changeAt).getTime()) / 60000) : null;
    const timeTxt = now.toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" });
    let moveTxt = "";
    if (ageMin !== null) {
      const ic = ageMin < 1 ? "🟢" : (ageMin < 24 * 60 ? "🟢" : (ageMin < 7 * 24 * 60 ? "🟡" : "🔴"));
      moveTxt = " · " + ic + " " + (ageMin < 1 ? "זז עכשיו" : "קבוע " + (ageMin < 60 ? ageMin + "ד׳" : Math.round(ageMin / 60) + "שע׳"));
    }
    pchip.textContent = "עודכן " + timeTxt + moveTxt;
    pchip.title = "מדד-דופק: נבדק ב-" + timeTxt + " (כל 45 דק׳ / במעבר-דף). מדד-תנועה: הספירות (שאלות/פעולות/חוטים) השתנו לאחרונה לפני " + (ageMin == null ? "—" : ageMin + " דק׳") + ".";
  }
}

async function loadCounts(token) {
  const c = { questions: null, actions: null, threads: null, briefNew: false };
  // שלב 2 (חוזה §6.6 [פ17]): כל המונים נגזרים מ-engine-board.json בלבד. לוח שנפל = המונה נשאר null
  // (קופסה לא מוצגת) ולא "0 · הכול נסגר".
  const [src, bText] = await Promise.all([
    loadAllSources(token).catch(() => null),
    getDrivePathText(token, CONFIG.briefPath).catch(() => ""),
  ]);
  if (src && !(src.failed && src.failed.length)) { c.questions = src.counts.questions; c.actions = src.counts.actions; }
  if (bText) { try { const d = JSON.parse(bText); c.briefNew = !!d.date && d.date !== localStorage.getItem(BRIEF_SEEN_KEY); c.creditLow = !!d.credit_low; c.budgetWarn = !!d.budget_warn; c.budgetPct = (d.budget && d.budget.pct != null) ? d.budget.pct : null; } catch { /* ignore */ } }
  try {
    const items = await listInbox(token, 50);
    c.threads = items.filter((it) => it.file && /\.md$/i.test(it.name) && it.name !== "commercial-threads.md").length;
  } catch { c.threads = 0; }
  return c;
}

let counts = null;
async function refreshCounts() {
  const token = await getToken();
  if (!token) return;
  // רשימות-הדומים חיות מאחורי ההזדהות (ראה domains.js). נטענות פעם אחת לסשן,
  // כאן, כי זו הנקודה הראשונה בהפעלה שיש בה טוקן. לא ממתינים לה: משטח שנפתח
  // לפני שהיא חזרה מציג את ברירת-המחדל המצומצמת ולא נשבר.
  primeDomains(token);
  try { counts = await loadCounts(token); paintCounts(counts); } catch { /* counts are best-effort */ }
}

// ---------- "המשך מכאן": unified card of everything waiting on you ----------
// Aggregates owner:assaf actions + open questions into ONE card at the top of home,
// so the first thing you see in the morning is what to pick up. Each row jumps to
// its tab; session-type items ("פתח שיחה ואמור: ...") get a 📋 that copies the
// trigger phrase to paste into a new Claude chat (session launcher v1).
const SESSION_RE = /נמשיך|פתח שיחה|אמור[:\s]/;
function triggerOf(text) {
  const q = text.match(/["'״“”„]([^"'״“”„\n]{3,})["'״“”„]/);
  if (q) return q[1].trim();
  const a = text.match(/אמור[:\s]+(.+)$/);
  if (a) return a[1].replace(/["'״“”„]/g, "").trim();
  return text.trim();
}
function copyTrigger(text) {
  const phrase = triggerOf(text);
  const done = () => toast("הטריגר הועתק · פתח צ'אט חדש והדבק");
  const fail = () => toast("העתקה נכשלה · " + phrase);
  try { (navigator.clipboard && navigator.clipboard.writeText(phrase) || Promise.reject()).then(done, fail); }
  catch { fail(); }
}
function resumeRow(item, kind) {
  const isSession = kind === "action" && SESSION_RE.test(item.text);
  const row = mk("button", "resume-item"); row.type = "button";
  row.appendChild(mk("span", "ri-ico", isSession ? "🔁" : (kind === "question" ? "❓" : "⏳")));
  const body = mk("span", "ri-body");
  body.appendChild(mk("span", "ri-txt", item.text.length > 90 ? item.text.slice(0, 88) + "…" : item.text));
  if (item.source) body.appendChild(mk("span", "ri-src", item.source));
  row.appendChild(body);
  if (isSession) {
    row.appendChild(mk("span", "ri-copy", "📋"));
    row.addEventListener("click", () => copyTrigger(item.text));
  } else {
    row.appendChild(mk("span", "ri-arrow", "←"));
    row.addEventListener("click", () => { location.hash = "#distribute"; });
  }
  return row;
}
function resumeCard(acts, qs) {
  const total = acts.length + qs.length;
  const card = mk("section", "resume");
  const h = mk("div", "shead");
  h.appendChild(mk("span", "over", "המשך מכאן")); h.appendChild(mk("span", "line"));
  h.appendChild(mk("span", "resume-count", total ? String(total) : "✓"));
  card.appendChild(h);
  if (!total) { card.appendChild(mk("div", "card empty", "אין דברים פתוחים שממתינים לך כרגע ✓")); return card; }
  const list = mk("div", "resume-list");
  const MAXN = 3; let shown = 0;   // 05/09/2026 (אסף): לא יותר משלוש-ארבע, והשאר מאחורי "ראה הכל"
  acts.forEach((a) => { if (shown < MAXN) { list.appendChild(resumeRow(a, "action")); shown++; } });
  qs.forEach((q) => { if (shown < MAXN) { list.appendChild(resumeRow(q, "question")); shown++; } });
  card.appendChild(list);
  if (total > MAXN) {
    const more = mk("button", "btn-ghost", `ועוד ${total - MAXN}… ראה הכל`);
    more.addEventListener("click", () => { location.hash = "#distribute"; });
    card.appendChild(more);
  }
  return card;
}
async function prependResume(container, token) {
  try {
    const [aText, qText] = await Promise.all([
      getDrivePathText(token, CONFIG.actionsPath).catch(() => ""),
      getDrivePathText(token, CONFIG.openQuestionsPath).catch(() => ""),
    ]);
    const node = resumeCard(listWaitingActions(aText || ""), listOpenQuestions(qText || ""));
    container.appendChild(node);   // 05/09/2026 (אסף): עבודה רגילה יורדת למטה, בקופסה משלה; הראש שמור לדחוף
  } catch { /* best-effort: never block the brief */ }
}
const DEMO_RESUME_ACTS = [
  { text: "המשך תזת המאסטר-קלאס — פתח שיחה ואמור: \"נמשיך את תזת המאסטר-קלאס\"", source: "masterclass" },
  { text: "אישור יועץ להצעת סעיף 7 בחוזה (דוגמה סינתטית)", source: "demo-contract" },
  { text: "פגישת תיאום, חמישי 17:00 ת\"א — מוכן להוספה ליומן", source: "demo-meet" },
];
const DEMO_RESUME_QS = [
  { text: "להפיק מכתב סיכום אחרי פגישת הייעוץ? (דוגמה)", source: "demo-consult" },
];
function prependResumeDemo(container) {
  container.insertBefore(resumeCard(DEMO_RESUME_ACTS, DEMO_RESUME_QS), container.firstChild);
}

// 21/07 (השלד, הכרעת אסף): הבית הוא הבריף עצמו - בלי מסך-דלתות באמצע. שלושת
// הכפתורים התחתונים הם הדלתות. מסך-הדלתות של 08/07 יצא; דלת-הנול חיה בחדר המכונות.
async function renderHome() {
  const c = pages.home;
  c.innerHTML = "";
  const wrap = mk("div");
  c.appendChild(wrap);
  await renderHomeBrief(wrap);
}

async function renderBriefPage() {   // #brief נשאר ככינוי לבית
  await renderHome();
}

async function renderHomeBrief(c) {
  c.innerHTML = "<p class='muted pad'>טוען בריף…</p>";
  const token = await getToken();
  if (token) {
    try {
      const [data, qs] = await Promise.all([loadBriefData(token), loadAllSources(token).catch(() => null)]);
      if (data) {
        // 21/07: הקופסאות החיות בתוך הבריף החליפו את פס-הצ'יפים (phoe) - מידע פעם אחת.
        // שלב 2 (§6.3): "המשך מכאן" ירד; "שאלות אליך" (qs) מרונדר בתוך הבריף, במקום ה-fronts.
        renderBrief(c, data, { onGotoThreads: gotoThreads, onRefreshNarrative: refreshNarrative, live: counts, token, qs });
        { const mm = renderMachineMetrics(data); if (mm) c.appendChild(mm); }   // 03/10/2026: מדדי-המכונה בתחתית הבית (שלב 2: אחרי "שאלות אליך" בסוף-שבוע)
        if (data.date) localStorage.setItem(BRIEF_SEEN_KEY, data.date);   // viewing home clears "new"
        paintCounts(counts);
        return;
      }
      c.innerHTML = "";
      c.appendChild(statusStrip());
      const e = mk("div", "card empty");
      e.appendChild(mk("h2", null, "אין בריף להיום עדיין"));
      e.appendChild(mk("p", "muted", "הבריף נוצר בבוקר ע\"י good-morning ונכתב ל-OneDrive. בינתיים אפשר לעבור לחוטים."));
      const go = mk("button", "btn-ghost", "מעבר לחוטים ←");
      go.addEventListener("click", gotoThreads);
      e.appendChild(go);
      c.appendChild(e);
      { const hq = renderHomeQuestions(qs, { token, demo: false, weekend: isWeekend(null) }); if (hq) c.appendChild(hq); }   // שלב 2: במקום "המשך מכאן" גם כשאין בריף
      paintCounts(counts);
      return;
    } catch (err) { c.innerHTML = "<p class='err-msg pad'>שגיאת בריף: " + err.message + "</p>"; return; }
  }
  loginGate(c, async () => {
    c.innerHTML = "<p class='muted pad'>טוען הדגמה…</p>";
    // 25/10/2026 (ספח 10 של שלב 1): קובץ-הדוגמה נטען פעם אחת ומשרת גם את הבריף וגם את מדדי-המכונה.
    try { const [sample, qs] = await Promise.all([loadSampleData(), loadDemoSources().catch(() => null)]); renderBrief(c, sample, { demo: true, onGotoThreads: gotoThreads, qs, live: qs ? { questions: qs.counts.questions, actions: qs.counts.actions, threads: null } : null }); const mm = renderMachineMetrics(sample); if (mm) c.appendChild(mm); }
    catch { c.innerHTML = "<p class='err-msg pad'>הדגמה לא זמינה</p>"; }
  });
}

async function renderCapture() {
  const c = pages.capture;
  const token = await getToken();
  if (token) { loadCapture(token, c); return; }
  loginGate(c, () => loadCaptureDemo(c));
}

async function renderThreads() {
  const c = pages.threads;
  c.innerHTML = "<p class='muted pad'>טוען חוטים…</p>";
  const token = await getToken();
  if (token) { await loadThreads(token, c); return; }
  loginGate(c, () => loadThreadsDemo(c));
}

async function renderQuestions() {
  const c = pages.questions;
  c.innerHTML = "<p class='muted pad'>טוען שאלות…</p>";
  const token = await getToken();
  if (token) { await loadQuestions(token, c); return; }
  loginGate(c, () => loadQuestionsDemo(c));
}

async function renderActions() {
  const c = pages.actions;
  c.innerHTML = "<p class='muted pad'>טוען פעולות…</p>";
  const token = await getToken();
  if (token) { await loadActions(token, c); return; }
  loginGate(c, () => loadActionsDemo(c));
}

// The distributor (Assaf 04/07): the three tabs become one button that shows what
// the catcher catches - threads + questions + actions unified in one page.
async function fillDistribute(c, token) {
  c.innerHTML = "";
  const boxes = [];
  // שלב 2 (§6.7): קופסת-השאלות ירדה (השאלות ב"שאלות אליך"); נשארים החוטים והפעולות.
  for (let i = 0; i < 2; i++) { const b = mk("div", "dist-sec"); c.appendChild(b); boxes.push(b); }
  if (token) { await loadThreads(token, boxes[0]); await loadActions(token, boxes[1]); }
  else { loadThreadsDemo(boxes[0]); loadActionsDemo(boxes[1]); }
}
async function renderDistribute() {
  const c = pages.distribute;
  c.innerHTML = "<p class='muted pad'>טוען…</p>";
  const token = await getToken();
  if (token) { await fillDistribute(c, token); return; }
  loginGate(c, () => fillDistribute(c, null));
}

// 19/07: חדר-המכונות בכיס - גרסה 2: הלוח וההכרעות עוברים דרך הענן (OneDrive/Graph,
// אותו צינור מאובטח של הלכידה), בלי שום חשיפת-רשת של השרת המקומי.
// גשר-הענן השני (19/07): מעבר-עיניים מתחת ללוח, אותו דפוס. שער-ההתחברות מוצג פעם
// אחת בתוך הלוח (כמו קודם); כשאין טוקן, מעבר-העיניים עובר ישר להדגמה - בלי שער
// כפול - בדיוק כמו שהמפיץ מציג הדגמה לשלושת הקופסאות שלו בלי לשער כל אחת בנפרד.
// 21/07 (הכרעת אסף): חדר המכונות = דלתות אל החדר האמיתי (localhost מהמחשב, הצינור
// הפרטי מהטלפון). רשימות-הכיס המתות הוסרו. אין צורך בטוקן Graph - זו לא קריאת ענן.
// 22/07 (משוב אסף): לא נכנסים לחדר-החי דרך הצינור (iframe דסקטופ, שירותים-מתים).
// משטח-הקידום מוצג ישירות בבית-עלמא, מותאם-טלפון, וקורא מהענן - חי גם כששירות
// במחשב כבוי. הנול, הלוח ומעבר-העיניים, כל אחד עם הכרעה שנכתבת ל-inbox.
// 23/07 (הכרעת אסף): הכפתור השלישי = עמוד-המענה "מה השאלה?" - המשטח שמנוקז
// בהפסקות: קבלות (מה הכרעת ומה קרה עם זה) + ממתינים לפי סולם-העדיפויות.
async function renderAnswer() {
  const c = pages.answer;
  c.innerHTML = "<p class='muted pad'>טוען…</p>";
  const token = await getToken();
  if (token) { await loadAnswer(token, c); return; }
  loginGate(c, () => loadAnswerDemo(c));
}

async function renderEngine() {
  const c = pages.engine;
  c.innerHTML = "";
  const board = mk("div"); board.innerHTML = "<p class='muted pad'>טוען לוח…</p>"; c.appendChild(board);
  const eyes = mk("div"); eyes.innerHTML = "<p class='muted pad'>טוען מעבר-עיניים…</p>"; c.appendChild(eyes);
  const loom = mk("div"); loom.innerHTML = "<p class='muted pad'>טוען את הנול…</p>"; c.appendChild(loom);
  const token = await getToken();
  if (token) {
    await loadEngineBoard(token, board);
    await loadEyesPass(token, eyes);
    await loadLoom(token, loom);
    return;
  }
  loginGate(board, () => loadEngineBoardDemo(board));
  loadEyesPassDemo(eyes);
  loadLoomDemo(loom);
}

async function route() {
  let r = (location.hash || "#home").replace("#", "");
  if (CAPTURE_ONLY) r = "capture";
  if (r === "questions") { r = "answer"; history.replaceState(null, "", "#answer"); }   // שלב 2 (§6.7): הפניה
  if (r === "brief") { showPage("home"); await renderBriefPage(); refreshCounts(); return; }
  const known = pages[r] ? r : "home";
  showPage(known);
  if (known === "home") await renderHome();
  else if (known === "capture") await renderCapture();
  else if (known === "distribute") await renderDistribute();
  else if (known === "engine") await renderEngine();
  else if (known === "answer") await renderAnswer();
  else if (known === "threads") await renderThreads();
  else if (known === "questions") await renderQuestions();
  else if (known === "actions") await renderActions();
  refreshCounts();   // keep the badges live after every navigation
}

// ry37: keep the app current through the day, not just at the morning brief.
// Refresh counts when the app returns to the foreground and on a slow interval.
// Re-render only the home page (never a page with a form being filled).
function onForeground() {
  drainQueue();   // 08/11: captures waiting in the phone queue leave as soon as possible
  refreshCounts();
  const r = (location.hash || "#home").replace("#", "");
  if (!CAPTURE_ONLY && (r === "home" || r === "")) renderHome();
}

async function main() {
  if ("serviceWorker" in navigator) {
    // Self-update (fix 30/06): register-and-forget left installed PWAs stuck on
    // cached code (deploys never reached the phone). Now: reload once when a NEW
    // worker takes control (guarded to first-controlled pages so a first install
    // doesn't reload), and re-check for a new worker on every foreground.
    let swReloading = false;
    if (navigator.serviceWorker.controller) {
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (swReloading) return;
        swReloading = true;
        window.location.reload();
      });
    }
    navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" }).then((reg) => {
      const checkUpdate = () => { try { reg.update(); } catch { /* offline */ } };
      window.addEventListener("focus", checkUpdate);
      document.addEventListener("visibilitychange", () => { if (!document.hidden) checkUpdate(); });
    }).catch(() => {});
  }
  // p393 (21/07): מטען-שיתוף מאנדרואיד (share_target במניפסט) מגיע כ-?title/text/url.
  // מפקידים אותו, מנקים את הכתובת, ומנתבים ללוכד - שם הגיליון נפתח ממולא.
  try {
    const sp = new URLSearchParams(location.search);
    if (sp.has("url") || sp.has("text") || sp.has("title")) {
      sessionStorage.setItem("pending-share", JSON.stringify({
        title: sp.get("title") || "", text: sp.get("text") || "", url: sp.get("url") || "",
      }));
      history.replaceState(null, "", location.pathname + "#capture");
    } else if (sp.has("share")) {
      // 01/11/2026: the POST share_target (images/audio) - sw.js stored it in IndexedDB
      // and redirected here; capture.js takes it from there.
      history.replaceState(null, "", location.pathname + "#capture");
    }
  } catch { /* share is best-effort - never block boot */ }

  if (CAPTURE_ONLY) {
    document.body.classList.add("capture-only");
    document.title = "חוטים";
    const t = document.querySelector(".strip .title"); if (t) t.textContent = "חוטים";
  }

  await initAuth();
  setAuthChip();
  drainQueue();
  window.addEventListener("online", () => drainQueue());

  document.getElementById("chip-auth").addEventListener("click", () => { if (!account()) signIn(); });
  document.querySelectorAll(".nav-btn").forEach((b) => b.addEventListener("click", () => { location.hash = "#" + b.dataset.route; }));
  window.addEventListener("hashchange", route);

  window.addEventListener("focus", onForeground);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) onForeground(); });
  setInterval(refreshCounts, 45 * 60 * 1000);   // ry37: ~45 min rolling refresh

  await route();
}

main();
