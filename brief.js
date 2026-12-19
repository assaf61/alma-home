// Home page = the morning brief, rendered live.
// The renderer is extracted verbatim-in-spirit from
// skills/good-morning/tools/brief-template.html (renderAll), adapted to:
//   - render into a passed container (not a fixed #app)
//   - drop the inline interactive triage (that is now the dispatcher page);
//     instead show a compact CTA that routes to #threads
//   - take data live (no embedded encrypted payload / forge)
import { CONFIG } from "./config.js";
import { getDrivePathText, getDrivePathBlob, getDriveWebUrl } from "./graph.js";
import { openNote, localNotes } from "./capture.js";
import { handleButton, validHandle, renderHomeQuestions } from "./answer.js";
import { submitAnswer, cardId } from "./counter.js";
import { speak, micButton, toast } from "./ui.js";

const LOGO = "./alma-enso.jpg";

function mk(tag, cls, txt) { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }
function listOf(arr) { const u = document.createElement("ul"); arr.forEach((x) => u.appendChild(mk("li", null, x))); return u; }
function detail(label, node) { const d = document.createElement("details"); d.appendChild(mk("summary", null, label)); d.appendChild(node); return d; }
function sec(over) { const s = mk("section"); const h = mk("div", "shead"); h.appendChild(mk("span", "over", over)); h.appendChild(mk("span", "line")); s.appendChild(h); return s; }
function isTime(s) { return /[0-9].*[:\u2013-]/.test(s); }

// 03/10/2026 (שלב 1, חוזה "מרנדר-המהדורה"): הערות HTML, ---, **bold**, טבלאות, גדרות-קוד,
// קישורים וסדר מעקב-אימוצים. הכל בבנייה ב-DOM, בלי innerHTML. זהה ל-brief-template.html.
// 19/12/2026 (חוט mq8e, "אני רוצה שאם אני לוחץ על זה, אני קופץ ישר לשם"): קישור http(s) -
// גלוי או בתבנית [שם](כתובת) - נהיה קישור חי. נתיב-דיסק יחסי ([..](../x.html)) נשאר טקסט, כי מהטלפון הוא מת.
// התווית היא שם המקור ולא הכתובת המלאה: "importai · import-ai-478-math-for-alignment".
const LINK_RE = /\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)|(https?:\/\/[^\s<>()"']+[^\s<>()"'.,;:!?])/g;
function srcLabel(url) {
  try {
    const u = new URL(url);
    let host = u.hostname.replace(/^www\./, "");
    const parts = host.split(".");
    if (parts.length > 2 && /^(substack|bearblog|github|medium|blogspot|wordpress)$/.test(parts[parts.length - 2])) host = parts[0];
    else host = parts.length > 1 ? parts[parts.length - 2] : host;
    const seg = decodeURIComponent(u.pathname.split("/").filter(Boolean).pop() || "");
    return seg ? `${host} · ${seg}` : host;
  } catch { return url; }
}
function linkEl(url, label) {
  const a = mk("a", "src-link", label || srcLabel(url));
  a.href = url; a.target = "_blank"; a.rel = "noopener noreferrer";
  return a;
}
function textWithLinks(el, s) {
  let last = 0; LINK_RE.lastIndex = 0; let m;
  while ((m = LINK_RE.exec(s))) {
    if (m.index > last) el.appendChild(document.createTextNode(s.slice(last, m.index)));
    if (m[2]) el.appendChild(linkEl(m[2], m[1] || null)); else el.appendChild(linkEl(m[3]));
    last = LINK_RE.lastIndex;
  }
  if (last < s.length) el.appendChild(document.createTextNode(s.slice(last)));
}
function inlineInto(el, text) {
  const clean = String(text).replace(/\[([^\]]*)\]\((?!https?:)[^)]*\)/g, "$1").replace(/`([^`]+)`/g, "$1");
  clean.split(/\*\*(.+?)\*\*/).forEach((part, i) => {
    if (!part) return;
    if (i % 2) textWithLinks(el.appendChild(mk("strong")), part); else textWithLinks(el, part);
  });
  return el;
}
function mkI(tag, cls, txt) { return inlineInto(mk(tag, cls), txt); }
function fmtActionDate(on) {
  const m = String(on == null ? "" : on).match(/(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}` : "";
}
function mdInto(root, md) {
  let src = String(md).replace(/\r\n?/g, "\n");
  // מעקב-אימוצים: הבלוק שנפתח בסמן, עד ה---  הראשון, עובר לסוף אחרי גוף המהדורה.
  const marker = "<!-- alma-adoption-footer -->";
  if (src.trimStart().startsWith(marker)) {
    const after = src.trimStart().slice(marker.length).replace(/^\n/, "");
    const ls = after.split("\n");
    const cut = ls.findIndex((l) => /^-{3,}$/.test(l.trim()));
    if (cut >= 0) src = ls.slice(cut + 1).join("\n") + "\n\n" + ls.slice(0, cut).join("\n");
  }
  src = src.replace(/<!--[\s\S]*?-->/g, "");
  const lines = src.split("\n");
  let list = null;
  const addLi = (txt) => {
    if (!list) { list = mk("ul", "ed-l"); root.appendChild(list); }
    list.appendChild(mkI("li", null, txt));
  };
  const isSep = (s) => /^\|?[\s:|-]+\|?$/.test(s.trim()) && s.includes("-");
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (!t) { list = null; continue; }
    if (/^-{3,}$/.test(t)) { list = null; continue; }
    if (t.startsWith("```")) {
      const isActions = /^```\s*json\s+actions\b/i.test(t);
      let j = i + 1; const buf = [];
      while (j < lines.length && !lines[j].trim().startsWith("```")) { buf.push(lines[j]); j++; }
      i = j; list = null;
      if (isActions) {
        try {
          const arr = JSON.parse(buf.join("\n"));
          const acts = Array.isArray(arr) ? arr : (arr && Array.isArray(arr.actions) ? arr.actions : []);
          acts.forEach((a) => {
            const name = a && (a.item || a.title || a.text);
            if (!name) return;
            const dd = fmtActionDate(a.on);
            addLi(String(name) + (dd ? " · עד " + dd : ""));
          });
        } catch { /* כשל-פענוח = הבלוק לא מוצג */ }
        list = null;
      }
      continue;
    }
    if (t.startsWith("|")) {
      if (isSep(lines[i + 1] || "")) { i++; list = null; continue; }   // כותרת-טבלה + |---| נבלעות
      if (isSep(t)) continue;
      const cells = t.replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim()).filter(Boolean);
      if (cells.length) addLi(cells.join(" · "));
      continue;
    }
    const h = t.match(/^(#{1,4})\s+(.*)$/);
    if (h) { list = null; root.appendChild(mkI(h[1].length <= 2 ? "h2" : "h3", "ed-h", h[2])); continue; }
    if (/^[-*]\s+/.test(t)) { addLi(t.replace(/^[-*]\s+/, "")); continue; }
    list = null; root.appendChild(mkI("p", "ed-p", t));
  }
}

// צופה-הגרפים (01/08): דף-הדשבורד השבועי נמשך חי מ-OneDrive באותו צינור Graph
// שהבריף עצמו עובר בו, ומוצג ב-iframe מעל האפליקציה - בלי לצאת מה-PWA ובלי
// חשיפה ציבורית. srcdoc הוא same-origin, כך שה-JS הפנימי של הדשבורד רץ כרגיל.
function openGraphsOverlay(token, path, date) {
  const ov = mk("div", "graphs-overlay");
  const bar = mk("div", "graphs-bar");
  const close = mk("button", "btn-ghost", "✕ סגירה");
  close.type = "button";
  // 19/12 (סקירת הגרפים, "ב: לכל גרף"): 💬 בכל כרטיס בתוך הדף שולח postMessage, וכאן הוא נפתח כהערה
  // שמעוגנת לגרף המסוים: graphs:<date>:<card>. רק הודעות מה-iframe של הצופה הזה מתקבלות.
  let fr = null;
  const onGraphNote = (e) => {
    const d = e.data;
    if (!fr || e.source !== fr.contentWindow || !d || d.type !== "alma-graph-note" || !date) return;
    const card = String(d.card || "").replace(/[^a-z0-9-]/gi, "").slice(0, 40);
    if (!card) return;
    openNote({ surface: "graphs", date, key: "graphs:" + date + ":" + card, title: String(d.title || card).slice(0, 80) + " · " + date }, { demo: notesCtx.demo });
  };
  window.addEventListener("message", onGraphNote);
  const shut = () => { window.removeEventListener("message", onGraphNote); ov.remove(); };
  close.addEventListener("click", shut);
  bar.appendChild(close);
  bar.appendChild(mk("span", "over", "הסיכום בגרפים"));
  // 19/12 (שכבת התגובה): הערה על הגרפים מתוך הצופה עצמו. התוכן של הגרפים לא נגוע כאן.
  if (date) bar.appendChild(noteBtn({ surface: "graphs", date, key: "graphs:" + date, title: "הסיכום בגרפים · " + date }, "💬 הערה על הגרפים"));
  ov.appendChild(bar);
  const body = mk("div", "graphs-body");
  body.appendChild(mk("p", "muted pad", "טוען את הגרפים…"));
  ov.appendChild(body);
  ov.tabIndex = -1;
  ov.addEventListener("keydown", (e) => { if (e.key === "Escape") shut(); });
  document.body.appendChild(ov);
  ov.focus();
  getDrivePathText(token, path).then((html) => {
    body.innerHTML = "";
    if (!html) { body.appendChild(mk("p", "err-msg pad", "דף-הגרפים לא נמצא ב-OneDrive")); return; }
    fr = document.createElement("iframe");
    fr.className = "graphs-frame";
    fr.setAttribute("title", "הסיכום בגרפים");
    fr.srcdoc = html;
    body.appendChild(fr);
  }).catch((e) => {
    body.innerHTML = "";
    body.appendChild(mk("p", "err-msg pad", "שגיאה בטעינת הגרפים: " + e.message));
  });
}

// ---------- שכבת התגובה (19/12/2026, חוטים n23u, mmzg, mq8e) ----------
// אסף: "בכל בריף באשר הוא, על כל נושא, על כל פסקה, על כל גרף... יהיה לי אפשרות להכניס הודעה קולית או טקסט".
// 💬 פותח את הלוכד (openNote) עם עוגן. ההערה נשמרת כחוט רגיל ב-Alma.R, מופיעה מיד מתחת לעוגן
// (מהטלפון עצמו), ואחר-כך מ-brief-notes.json שהמכונה בונה (brief_notes.py) - יחד עם תשובת המכונה.
// מפתח קבוע לכל עוגן: כרטיס לפי כותרתו ומקור לפי כתובתו חוזרים בכל יום שהם עולים; פרק-מהדורה
// חדש מקבל את ההערות הקודמות דרך בונה-המהדורה, שמצמיד "מה אמרת על זה" לפרק המתאים.
const NOTES_PATH = "Alma Mind/Alma.R/00-system/brief/brief-notes.json";
const noteSlots = new Map();      // key -> [div.note-slot]
let notesIdx = null;              // { notes: { key: [ {at,kind,text,answer,file} ] } }
let notesCtx = { token: null, demo: false };
const normKey = (s) => String(s || "").replace(/\s+/g, " ").trim().slice(0, 90);
function noteSlot(key) {
  const el = mk("div", "note-slot"); el.dataset.key = key;
  if (!noteSlots.has(key)) noteSlots.set(key, []);
  noteSlots.get(key).push(el);
  paintSlot(el, key);
  return el;
}
function fmtNoteAt(iso) {
  const t = new Date(iso); if (isNaN(t)) return "";
  const f = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jerusalem", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(t);
  const g = (k) => (f.find((p) => p.type === k) || {}).value || "";
  return `${g("day")}/${g("month")} ${g("hour")}:${g("minute")}`;
}
function notesFor(key) {
  const idx = (notesIdx && notesIdx.notes && notesIdx.notes[key]) || [];
  const seen = new Set(idx.map((n) => n.file));
  const loc = localNotes().filter((n) => n.key === key && !seen.has(n.file));
  return idx.concat(loc).sort((a, b) => String(a.at).localeCompare(String(b.at)));
}
function paintSlot(el, key) {
  el.innerHTML = "";
  const list = notesFor(key);
  if (!list.length) { el.hidden = true; return; }
  el.hidden = false;
  list.forEach((n) => {
    const row = mk("div", "note-row");
    const head = mk("div", "note-head", "💬 " + (fmtNoteAt(n.at) || "") + (n.date && n.surface === "edition" && n.from_prev ? " · מהמהדורה של " + n.date : ""));
    row.appendChild(head);
    const body = (n.text || "").trim();
    row.appendChild(mk("div", "note-txt", body || (n.kind === "voice" ? "🎤 הערה קולית · התמליל בדרך" : n.kind === "photo" ? "🖼 תמונה" : "…")));
    if (n.answer) {
      const a = mk("div", "note-ans");
      const short = String(n.answer).length > 280 ? String(n.answer).slice(0, 280) + "…" : String(n.answer);
      a.appendChild(mk("span", "note-ans-lbl", "המכונה" + (n.answer_at ? " · " + fmtNoteAt(n.answer_at) : "") + ": "));
      a.appendChild(document.createTextNode(short));
      row.appendChild(a);
    } else if (n.pending) {
      row.appendChild(mk("div", "note-meta", "נשמר · ממתין לסבב הבא של המכונה"));
    }
    el.appendChild(row);
  });
}
function paintAllSlots() { noteSlots.forEach((els, key) => els.forEach((el) => el.isConnected && paintSlot(el, key))); }
window.addEventListener("alma-note", () => paintAllSlots());
async function loadNotesIndex(token) {
  if (!token) return;
  try {
    const raw = await getDrivePathText(token, NOTES_PATH);
    notesIdx = raw ? JSON.parse(raw) : { notes: {} };
    paintAllSlots();
  } catch { /* בלי האינדקס עדיין מוצגות ההערות שנכתבו מהמכשיר הזה */ }
}
function noteBtn(about, label) {
  const b = mk("button", "note-btn", label || "💬"); b.type = "button";
  b.title = "הערה"; b.setAttribute("aria-label", "הערה על " + (about.title || ""));
  b.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); openNote(about, { demo: notesCtx.demo }); });
  return b;
}

// מקור: לחיצה פותחת גיליון עם שתי דלתות - "פתח את המקור" ו"הערה על המקור" (הכרעת אסף 19/12: "צריך את שני הדברים").
// שם-קובץ מתורגם לנתיב OneDrive ונפתח דרך webUrl; מה שלא נמצא נשאר עם הערה בלבד.
function fileCandidates(src) {
  const m = String(src).match(/[^\s,;"'«»()]+\.(md|json|html|pdf|docx|xlsx|txt|csv)\b/i);
  if (!m) return [];
  const p = m[0].replace(/\\/g, "/").replace(/^\/+/, "");
  const name = p.split("/").pop();
  const out = [];
  if (/^Alma\.R\//.test(p) || /^Alma\.Threads\//.test(p)) out.push("Alma Mind/" + p);
  if (/^(OD - |Alma Mind\/)/.test(p)) out.push(p);
  if (/^HANDOVER-/i.test(name)) out.push("OD - Alma/IT/AI/AI - מקומי/handovers/" + name);
  if (name === "actions.md") out.push("Alma Mind/Alma.R/00-system/actions.md");
  if (!p.includes("/")) out.push("Alma Mind/Alma.R/00-system/" + name, "Alma Mind/Alma.R/10-wiki/" + name);
  return out;
}
function openSourceSheet(src, label, ctx) {
  const isUrl = /^https?:\/\//.test(src);
  const key = "src:" + normKey(src);
  const about = { surface: "source", date: ctx.date || "", key, title: label || src, src };
  const wrap = mk("div", "cap-overlay"); wrap.id = "src-sheet-wrap";
  const back = mk("div", "cap-backdrop"); back.addEventListener("click", () => wrap.remove());
  const sheet = mk("div", "cap-sheet");
  sheet.appendChild(mk("div", "cap-sheet-title", "מקור · " + (label || src)));
  const row = mk("div", "cap-sheet-row");
  const cands = isUrl ? [] : fileCandidates(src);
  if (isUrl || cands.length) {
    const op = mk("button", "btn-primary", "↗ פתח את המקור"); op.type = "button";
    op.addEventListener("click", async () => {
      if (isUrl) { window.open(src, "_blank", "noopener"); return; }
      if (!ctx.token) { toast("מצב הדגמה · אין חיבור ל-OneDrive"); return; }
      const w = window.open("about:blank", "_blank");
      for (const c of cands) {
        try { const u = await getDriveWebUrl(ctx.token, c); if (u) { if (w) w.location.href = u; else location.href = u; return; } } catch { /* next */ }
      }
      if (w) w.close();
      toast("הקובץ לא נמצא ב-OneDrive · אפשר להשאיר עליו הערה");
    });
    row.appendChild(op);
  } else {
    sheet.appendChild(mk("p", "hint", "המקור הזה הוא שם בלבד, בלי קובץ שאפשר לפתוח. ההערה עליו עדיין נשמרת ונקשרת אליו."));
  }
  const nb = mk("button", isUrl || cands.length ? "btn-ghost" : "btn-primary", "💬 הערה על המקור"); nb.type = "button";
  nb.addEventListener("click", () => { wrap.remove(); openNote(about, { demo: ctx.demo }); });
  row.appendChild(nb);
  sheet.appendChild(row);
  sheet.appendChild(noteSlot(key));
  wrap.appendChild(back); wrap.appendChild(sheet);
  document.body.appendChild(wrap);
}

// מהדורה: 💬 על כל פרק (h2), ולחיצה על פסקה פותחת לה 💬 משלה. קישורי-מקור עוברים לגיליון-המקור.
function annotateEdition(root, date, ctx) {
  let chapter = { title: "פתיח המהדורה", key: `ed:${date}:פתיח` };
  let pi = 0;
  Array.from(root.children).forEach((el) => {
    if (el.tagName === "H2" || el.tagName === "H3") {
      if (el.tagName === "H2") { chapter = { title: normKey(el.textContent), key: `ed:${date}:${normKey(el.textContent)}` }; pi = 0; }
      const about = { surface: "edition", date, key: el.tagName === "H2" ? chapter.key : `${chapter.key}:${normKey(el.textContent)}`, title: normKey(el.textContent) };
      el.appendChild(noteBtn(about));
      el.after(noteSlot(about.key));
      return;
    }
    if (!(el.classList.contains("ed-p") || el.classList.contains("ed-l"))) return;
    pi++;
    const about = { surface: "edition", date, key: `${chapter.key}:p${pi}`, title: chapter.title, quote: normKey(el.textContent).slice(0, 400) };
    const slot = noteSlot(about.key);
    el.after(slot);
    el.classList.add("note-able");
    el.addEventListener("click", (e) => {
      if (e.target.closest("a")) return;
      const nx = el.nextElementSibling && el.nextElementSibling.classList.contains("note-para-btn") ? el.nextElementSibling : null;
      root.querySelectorAll(".note-para-btn").forEach((b) => b.remove());
      if (nx) return;   // לחיצה שנייה סוגרת
      const b = noteBtn(about, "💬 הערה על הפסקה"); b.classList.add("note-para-btn");
      el.after(b);
    });
  });
  root.addEventListener("click", (e) => {
    const a = e.target.closest("a.src-link");
    if (!a) return;
    e.preventDefault();
    openSourceSheet(a.href, a.textContent, ctx);
  });
}

// jbwv (חלק א): ברכה לפי שעת היום, מחושבת בכל פתיחה. לוגיקת תצוגה טהורה, בלי LLM, אפס עלות.
// מתרעננת אוטומטית עם renderHome בכל חזרה לפורגראונד (ry37), כך שהברכה תמיד תואמת לשעה.
function greeting() {
  const h = new Date().getHours();
  if (h >= 5 && h < 12) return "בוקר טוב";
  if (h >= 12 && h < 18) return "צהריים טובים";
  return "ערב טוב";
}

// Truth-stamp helper (19/06 fix, layer B): format the body-build time for humans.
function fmtStamp(iso) {
  try {
    const dt = new Date(iso), now = new Date();
    const hh = String(dt.getHours()).padStart(2, "0"), mm = String(dt.getMinutes()).padStart(2, "0");
    if (dt.toDateString() === now.toDateString()) return `היום ${hh}:${mm}`;
    return `${String(dt.getDate()).padStart(2, "0")}/${String(dt.getMonth() + 1).padStart(2, "0")} ${hh}:${mm}`;
  } catch { return String(iso); }
}

// ---------- 25/10/2026 (ע6, כרטיס 7 בקובץ-הידע של 03/10): valid_on בזמן ההצגה ----------
// הבונה מטביע valid_on על אירועי-היומן, על ההתראות לימים הבאים ועל פריטי-גוף עם מילת-זמן יחסית. בריף
// שנבנה הבוקר ונפתח מחר (הבנייה נכשלה, או לפני 05:30) אמר עד היום "היום" על אתמול. כאן מסננים מול שעון
// ירושלים: פריט שתוקפו עבר יורד, ומחרוזות doList/dontList נבדקות באותו רגקס של הבונה (REL_TIME_RE) מול
// body_date. המונה _expired מוצג בחותמת, כדי שחסר לא ייראה כמו ריק.
const REL_RE = /(^|[^֐-׿])(היום|מחר|מחרתיים|הערב|הבוקר|הלילה|אתמול|השבוע)(?![֐-׿])|ב?עוד (\d+|כמה) (דקות|שעות)|תוך שעה/;
function jerToday(now) { return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(now || new Date()); }
function jerHM(now) { return new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jerusalem", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(now || new Date()); }

export function applyValidOn(d, now) {
  if (!d) return d;
  const today = jerToday(now);
  const out = { ...d };
  let n = 0;
  const live = (it) => !(it && typeof it === "object" && it.valid_on && it.valid_on < today);
  ["today", "upcoming", "fronts", "spotlight", "cards"].forEach((k) => {
    if (!Array.isArray(d[k])) return;
    out[k] = d[k].filter(live);
    n += d[k].length - out[k].length;
  });
  if (Array.isArray(d.today) && d.today.length && !out.today.length) out._todayExpired = (d.today.find((t) => t && t.valid_on) || {}).valid_on || "אתמול";
  const bodyDay = d.body_date || String(d.body_built_at || "").slice(0, 10);
  if (bodyDay && bodyDay < today) {
    ["doList", "dontList"].forEach((k) => {
      if (!Array.isArray(d[k])) return;
      out[k] = d[k].filter((s) => !REL_RE.test(String(s)));
      n += d[k].length - out[k].length;
    });
  }
  if (n) out._expired = n;
  return out;
}

// Fetch the live brief JSON from OneDrive. Returns parsed data or null (no brief yet).
export async function loadBriefData(token) {
  const txt = await getDrivePathText(token, CONFIG.briefPath);
  if (!txt) return null;
  return JSON.parse(txt);
}

// Demo data for local development (not committed real data).
export async function loadSampleData() {
  const res = await fetch("./brief-sample.json", { cache: "no-store" });
  if (!res.ok) throw new Error("no sample");
  return res.json();
}

// ---------- 21/07: הבריף כמשטח-מצב (חזון אסף מסשן עלמא-הום) ----------
// 1. רצועת חירום עליונה: 0-3 עוצרי-יום בלבד; הורדה בנגיעה מלמדת את הסף.
// 2. "מאז שקראת": ביקור חוזר מציג דלתא, לא את מהדורת הבוקר שוב.
// 3. קופסאות חיות שסופרות: "נשארו 3, סגרת 4", וקופסה ריקה מכריזה שאתה משוחרר.
// 4. מהדורת הבוקר נשארת מקופלת בתחתית אחרי שנקראה ("מהדורת היום").
const VISIT_KEY = "brief-visit";
const DAY_BASE_KEY = "brief-day-base";
const DISMISS_KEY = "brief-urgent-dismissed";
const todayStr = () => new Date().toISOString().slice(0, 10);
function readLS(k, fb) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : fb; } catch { return fb; } }
function writeLS(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* non-fatal */ } }

// day base: the morning's counts, so the boxes can say "סגרת X מאז הבוקר".
function dayBase(liveCounts) {
  let base = readLS(DAY_BASE_KEY, null);
  if (!base || base.date !== todayStr()) {
    base = { date: todayStr(), ...liveCounts };
    writeLS(DAY_BASE_KEY, base);
  }
  return base;
}

// 21/07 בוקר (משוב אסף): קופסה היא דלת תמיד - גם ריקה. "אם יש שם משהו, כשאלחץ
// אגיע ואעבוד בו"; וכשאין, הלחיצה עדיין פותחת את המקום לוודא בעיניים.
function boxCard(label, n, base, onGo, freeText) {
  const b = mk("button", "card cta-card box" + (n === 0 ? " box-done" : ""));
  b.type = "button";
  if (n === 0) {
    b.appendChild(mk("span", "cta-num", "✓"));
    b.appendChild(mk("span", "cta-txt", freeText));
  } else {
    b.appendChild(mk("span", "cta-num", String(n)));
    const closed = base != null && base > n ? base - n : 0;
    b.appendChild(mk("span", "cta-txt", label + (closed > 0 ? ` · סגרת ${closed} מאז הבוקר` : "")));
  }
  b.appendChild(mk("span", "cta-arrow", "←"));
  if (onGo) b.addEventListener("click", onGo);
  return b;
}

// 15/10/2026 (סייר ההופעות, הכרעת אסף בישיבת-ההכרעות): בלוז וג'אז חיים בירושלים והסביבה.
// הסורק (AI - מקומי\gigs-scout, משימת "Alma gigs scout" בחמישי) כותב gigs-latest.json ליד
// הבריף; כאן הוא נשלף חי בכל פתיחה. הופעה שעברה יורדת כאן, ורשימה בת יותר מ-8 ימים מסומנת
// באדום, כך שסורק שמת נראה במשטח עצמו. ההזמנה תמיד באתר המכירה, בידיים של אסף.
const GIGS_STALE_DAYS = 8;
const GIGS_OPEN = 4;
const HE_MONTH = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"];
function localDay() { const t = new Date(); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`; }
function gigCard(g) {
  const c = mk("div", "card gig");
  const r = mk("div", "row");
  const w = mk("div", "when");
  const [, m, dd] = String(g.date).split("-");
  w.appendChild(document.createTextNode(`${g.weekday || ""} ${dd}/${m}`));
  if (g.time) { w.appendChild(mk("br")); w.appendChild(mk("span", "ltr", g.time)); }
  r.appendChild(w);
  const what = mk("div", "what");
  const t = mk("div", "gig-title", g.title);
  if (g.new) { t.appendChild(document.createTextNode(" ")); t.appendChild(mk("span", "tag trig", "חדש")); }
  if (g.sold_out) { t.appendChild(document.createTextNode(" ")); t.appendChild(mk("span", "tag asap", "אזל")); }
  what.appendChild(t);
  if (g.style) what.appendChild(mk("div", "muted", g.style));
  const where = [g.venue, g.city].filter(Boolean).join(", ");
  const line = [where, g.price].filter(Boolean).join(" · ");
  if (line) what.appendChild(mk("div", "muted", line));
  if (g.far_reason) what.appendChild(mk("div", "muted", g.far_reason));
  if (g.url && /^https?:\/\//i.test(g.url)) {   // רק קישור רשת; לעולם לא javascript: מתוך הנתונים
    const a = mk("a", "gig-link", "לעמוד ההופעה ←");
    a.href = g.url; a.target = "_blank"; a.rel = "noopener";
    what.appendChild(a);
  }
  r.appendChild(what); c.appendChild(r);
  return c;
}
function venueCard(v) {
  const c = mk("div", "card gig venue");
  c.appendChild(mk("div", "gig-title", v.name + (v.city ? " · " + v.city : "") + (v.area === "far" ? " · רחוק" : "")));
  if (v.music || v.kind) c.appendChild(mk("div", "muted", [v.kind, v.music].filter(Boolean).join(" · ")));
  c.appendChild(mk("div", "muted", v.regular ? v.regular : "אין ערב קבוע ידוע · הלוח בדף שלהם"));
  // 20/10 (הערת אסף 17/10): מפה לבד לא אומרת אם יש הופעה. קישור ראשון = איפה שהם מפרסמים את הלוח,
  // קישור שני = מפה, כי זה מה שצריך כשיוצאים.
  const LBL = { schedule: "לוח ההופעות ←", social: "הדף שלהם, שם הלוח ←", search: "חיפוש הופעות ←" };
  const links = mk("div", "gig-links");
  const add = (href, label) => {
    if (!href || !/^https?:\/\//i.test(href)) return;
    const a = mk("a", "gig-link", label);
    a.href = href; a.target = "_blank"; a.rel = "noopener";
    links.appendChild(a);
  };
  add(v.link, LBL[v.link_kind] || "לדף המקום ←");
  if (v.map && v.map !== v.link) add(v.map, "מפה ←");
  if (links.childNodes.length) c.appendChild(links);
  return c;
}
function gigSpeech(g) {
  const [, m, dd] = String(g.date).split("-");
  const when = `יום ${g.weekday || ""}, ${Number(dd)} ב${HE_MONTH[Number(m) - 1] || ""}` + (g.time ? `, בשעה ${g.time}` : "");
  return [when, g.title, g.style, [g.venue, g.city].filter(Boolean).join(", "), g.price ? "מחיר " + g.price : ""]
    .filter(Boolean).join(". ");
}
function renderGigs(app, { token, demo }) {
  if (!token && !demo) return;
  const s = sec("הופעות · בלוז וג'אז");
  s.classList.add("sec-gigs");
  s.hidden = true;
  app.appendChild(s);
  (async () => {
    let data = null;
    try {
      if (token) {
        const txt = await getDrivePathText(token, CONFIG.briefPath.replace("brief-latest.json", "gigs-latest.json"));
        data = txt ? JSON.parse(txt) : null;
      } else {
        const res = await fetch("./gigs-sample.json", { cache: "no-store" });
        data = res.ok ? await res.json() : null;
      }
    } catch { data = null; }
    if (!data) return;   // הסורק עוד לא רץ - אין קופסה
    const today = localDay();
    const near = (data.near || []).filter((g) => g && g.date >= today);
    const far = (data.far || []).filter((g) => g && g.date >= today);
    const ageDays = data.generated_at ? (Date.now() - new Date(data.generated_at).getTime()) / 864e5 : Infinity;
    if (!(ageDays < GIGS_STALE_DAYS)) {
      const st = mk("div", "brief-stamp stale");
      st.appendChild(mk("span", "bs-when", "⚠ רשימת ההופעות לא עודכנה מאז " + (data.generated_at ? fmtStamp(data.generated_at) : "לא ידוע")));
      st.appendChild(mk("span", "bs-msg", "הסורק השבועי לא רץ. ייתכן שחסרות הופעות חדשות."));
      s.appendChild(st);
    }
    if (!near.length) {
      const c = mk("div", "card");
      c.appendChild(mk("p", "muted", "אין כרגע הופעות בלוז או ג'אז באזור בשמונת השבועות הקרובים."));
      s.appendChild(c);
    }
    near.slice(0, GIGS_OPEN).forEach((g) => s.appendChild(gigCard(g)));
    if (near.length > GIGS_OPEN) {
      const rest = mk("div");
      near.slice(GIGS_OPEN).forEach((g) => rest.appendChild(gigCard(g)));
      const more = near.length - GIGS_OPEN;
      s.appendChild(detail(more === 1 ? "עוד הופעה אחת באזור" : `עוד ${more} הופעות באזור`, rest));
    }
    if (far.length) {
      const fr = mk("div");
      far.forEach((g) => fr.appendChild(gigCard(g)));
      s.appendChild(detail(`רחוק · תל אביב (${far.length})`, fr));
    }
    // ברים, פאבים ומועדונים (הכרעת אסף 15/10): רבים מפרסמים רק ברשתות, אז כאן הם רשימה -
    // הערב הקבוע אם ידוע, וקישור לדף שלהם. הלוח עצמו נבדק בלחיצה.
    const venues = (data.venues || []).filter((v) => v && v.name);
    if (venues.length) {
      const vr = mk("div");
      venues.forEach((v) => vr.appendChild(venueCard(v)));
      const chk = venues.map((v) => v.checked || "").sort().pop();
      if (chk) { const [, m, dd] = chk.split("-"); vr.appendChild(mk("p", "hint", `הרשימה נבדקה ${dd}/${m} · ערב קבוע ממקור ישן מסומן כך`)); }
      s.appendChild(detail(`ברים ומועדונים · ערבים קבועים (${venues.length})`, vr));
    }
    // 22/10/2026: מה שהסורק לא הכניס (errors) נראה כאן, כי זה המשטח שאסף רואה. צילום-לוח שלא נקרא
    // ומקום שלא נבדק - כלשונם; תקלת מקור או מודל - שורה אחת עם מספר, בלי שמות טכניים. לא בהקראה.
    const errs = (data.errors || []).filter((e) => typeof e === "string" && e.trim());
    if (errs.length) {
      const mine = errs.filter((e) => e.startsWith("צילום ") || e.startsWith("מקום שלא נבדק"));
      const tech = errs.length - mine.length;
      const ul = mk("ul");
      mine.forEach((e) => ul.appendChild(mk("li", null, e)));
      if (tech) ul.appendChild(mk("li", null, (tech === 1 ? "תקלה אחת" : `${tech} תקלות`) + " בסריקה האחרונה, ייתכן שחסרות הופעות"));
      s.appendChild(detail(`לא נכנס לקופסה (${ul.childNodes.length})`, ul));
    }
    const foot = mk("div", "gig-foot");
    if (near.length || far.length) {
      const tts = mk("button", "iconbtn", "🔊 הקרא לי"); tts.type = "button";
      tts.addEventListener("click", () => speak(near.concat(far).map(gigSpeech).join(". ")));
      foot.appendChild(tts);
    }
    const nxt = data.next_scan ? " · הסריקה הבאה " + fmtStamp(data.next_scan) : "";
    foot.appendChild(mk("span", "hint", "עודכן " + (data.generated_at ? fmtStamp(data.generated_at) : "") + nxt + " · מחיר ושעה לאמת באתר המכירה"));
    s.appendChild(foot);
    s.hidden = false;
  })();
}

export function renderBrief(container, d, { demo = false, onGotoThreads, onRefreshNarrative, live = null, token = null, qs = null } = {}) {
  d = applyValidOn(d);
  container.innerHTML = "";
  const app = container;
  // 19/12 (שכבת התגובה): כל רינדור מתחיל רשימת-עוגנים חדשה ומושך את אינדקס ההערות ברקע.
  noteSlots.clear();
  notesCtx = { token, demo };
  const briefDate = jerToday();   // תאריך הקריאה; מפתח הכרטיס אינו תלוי בו
  loadNotesIndex(token);
  // 31/07 (מסך רחב, עוגן-מחלקה בלבד): שום כלל CSS לא נוגע ב-.brief-surface מתחת
  // ל-900px - האפשור הזה אפס-השפעה על מובייל, ומספק ל-app.css נקודת-אחיזה
  // לפריסת שני-הטורים בדסקטופ (ראה app.css).
  app.classList.add("brief-surface");

  // read-stamp: what did he see last, and is the morning edition already read?
  // 03/10/2026 (שלב 1, חוזה §1,§5): הפריסה לפי d.weekend + d.edition בלבד (לא שעון הדפדפן);
  // החותמת, "מאז שקראת" והקיפול קוראים display_* עם נפילה ל-body_*.
  // אימות פייבל #6: Pages חדש מול brief-latest.json ישן (בלי weekend) - מהדורה קיימת עדיין מפעילה פריסת סוף-שבוע.
  const WE = d.weekend === true || (d.weekend === undefined && !!(d.edition && d.edition.md));
  const builtAt = d.display_built_at || d.body_built_at || d.generated_at || null;
  const prevVisit = readLS(VISIT_KEY, null);
  writeLS(VISIT_KEY, { at: new Date().toISOString() });
  const alreadyRead = !!(prevVisit && builtAt && new Date(prevVisit.at) > new Date(builtAt));

  // header
  const head = mk("header", "brief-head");
  const g = mk("div", "hgreet");
  const greet = greeting();
  g.appendChild(mk("p", "over", greet));
  const h1 = mk("h1");
  h1.appendChild(document.createTextNode(greet + ", "));
  h1.appendChild(mk("strong", null, "אסף"));
  g.appendChild(h1);
  if (d.date) g.appendChild(mk("p", "muted", d.date));
  if (d.pulse) { const pulse = mk("div", "pulse"); d.pulse.forEach((p) => pulse.appendChild(mk("span", null, p))); g.appendChild(pulse); }
  head.appendChild(g);
  app.appendChild(head);

  // 01/09 (RESTRUCTURE הכרעה 2): מהדורת-רדיו - הבריף שהוקלט על התחנה (הילה+אווה)
  // ומונח בפיד. מתנגן מכל מקום. בלי token (דמו/מנותק) אין נגן - קישור שמת מוסתר (הכרעה 4).
  // 03/10/2026 (חוזה §4): פס-רדיו רק כש-d.radio === true.
  if (token && d.radio === true) {
    const radioWrap = mk("div", "radio-strip");
    app.appendChild(radioWrap);
    (async () => {
      try {
        const manTxt = await getDrivePathText(token, CONFIG.briefPath.replace("brief-latest.json", "brief-radio-latest.json"));
        if (!manTxt) return;
        const man = JSON.parse(manTxt);
        const mins = man.duration_sec ? `${Math.floor(man.duration_sec / 60)}:${String(Math.round(man.duration_sec % 60)).padStart(2, "0")}` : "";
        const btn = mk("button", "radio-btn", `🔊 מהדורת רדיו${mins ? " · " + mins : ""}`);
        radioWrap.appendChild(btn);
        btn.addEventListener("click", async () => {
          btn.disabled = true; btn.textContent = "טוען…";
          try {
            const blob = await getDrivePathBlob(token, CONFIG.briefPath.replace("brief-latest.json", "brief-radio-latest.mp3"));
            if (!blob) throw new Error("no mp3");
            const audio = document.createElement("audio");
            audio.controls = true; audio.src = URL.createObjectURL(blob); audio.autoplay = true;
            audio.className = "radio-audio";
            radioWrap.replaceChild(audio, btn);
          } catch { btn.textContent = "הרדיו לא נטען - נסה שוב"; btn.disabled = false; }
        });
      } catch { /* אין מהדורה בפיד - אין נגן, בשקט */ }
    })();
  }

  if (demo) {
    const banner = mk("div", "demo-banner", "מצב הדגמה · לא מחובר (נתונים סינתטיים)");
    app.appendChild(banner);
  }

  // --- רצועת החירום (0-3): עוצרי-יום בלבד. מקור: d.urgent, או זרקור בטון err.
  // פריט שהורד נרשם ליום הזה - ההורדה היא המורה של הסף.
  {
    const dis = readLS(DISMISS_KEY, {});
    const dismissed = dis.date === todayStr() ? (dis.ids || []) : [];
    // 01/09 הכרעה 3: שורת-העצירה (טיוטות ממתינות, SKILL שלב 1) קודמת לכל - עבודה גמורה שמחכה לשילוח.
    // 03/10/2026 (חוזה, רצועת-הדחוף): טיוטה = "🛑 טיוטה ל{to}: {subject} · {hours} שעות", לא JSON.
    const draftTitle = (w) => {
      if (typeof w === "string") return "🛑 " + w;
      if (w && w.title) return "🛑 " + w.title;
      const hrs = w && (w.hours != null ? w.hours : w.age_hours);
      return "🛑 טיוטה" + (w && w.to ? " ל" + w.to : "") + (w && w.subject ? ": " + w.subject : "") + (hrs != null ? " · " + hrs + " שעות" : "");
    };
    const stops = WE ? [] : (d.drafts_waiting || []).map((w, i) => ({ id: "dw-" + i, title: draftTitle(w), body: (w && w.body) || "", handle: (w && w.handle) || { kind: "url", target: "https://outlook.office.com/mail/drafts", label: "פתח את הטיוטות" }, url: w && w.url }));
    // פריטי mail_state.urgent עם exceptional מצטרפים לרצועה (גם בחול), עם url.
    const exc = ((d.mail_state && d.mail_state.urgent) || []).filter((u) => u && u.exceptional)
      .map((u, i) => ({ id: "ex-" + i, title: "✉️ " + (u.subject || "") + (u.from ? " · " + u.from : ""), body: u.why || "", url: u.url || "" }));
    // בסוף-שבוע: רק exceptional (בלי טיוטות, בלי err מהזרקור).
    const src = WE ? exc : stops.concat(d.urgent && d.urgent.length ? d.urgent
      : (d.spotlight || []).filter((s) => s.tone === "err").map((s, i) => ({ id: "sp-" + i, title: s.title, body: s.body, handle: s.handle, url: s.url }))).concat(exc);
    // שלב 2 (חוזה §6.4): "טפל בזה" = הידית. פריט בלי ידית תקפה לא נכנס לרצועה
    // (spotlight err בלי ידית נשאר בזרקור כטקסט). ידית = u.handle, או u.url כידית url.
    const handleOf = (u) => validHandle(u.handle) || (u.url ? validHandle({ kind: "url", target: u.url, label: "טפל בזה" }) : null);
    const items = src.filter((u) => !dismissed.includes(u.id) && handleOf(u)).slice(0, 3);
    if (items.length) {
      const strip = mk("div", "urgent-strip");
      // משוב אסף 21/07 בוקר: לחיצה על הקובייה פותחת אותה, ובפנים דלת "טפל בזה"
      // שמובילה למקום הטיפול המיידי. ההורדה קטנה והפיכה - "בטל" מיד, לא היעלמות.
      items.forEach((u) => {
        const btn = mk("button", "urgent-btn"); btn.type = "button";
        btn.appendChild(mk("span", "ub-t", u.title));
        const det = mk("div", "urgent-det"); det.hidden = true;
        if (u.body) det.appendChild(mk("p", "muted", u.body));
        const actRow = mk("div", "ub-actions");
        // 28/07 (תלונת אסף "לוחץ על מחבר ומגיע לדף מת, בלי אפילו שגיאה"): window.open אחרי await נחסם בשקט
        // בנייד. שלב 2: הכפתור הוא הידית (handleButton) - url כקישור אמיתי, השאר פעולות בתוך הלחיצה.
        const hnd = handleOf(u);
        const treat = handleButton({ ...hnd, label: hnd.kind === "url" ? "טפל בזה" : hnd.label }, { id: u.id }, { token, demo }, "btn-primary ub-treat");
        actRow.appendChild(treat);
        const demote = mk("button", "btn-ghost ub-demote", "לא עוצר-יום · הורד"); demote.type = "button";
        demote.addEventListener("click", (e) => {
          e.stopPropagation();
          const cur = readLS(DISMISS_KEY, {});
          const ids = cur.date === todayStr() ? (cur.ids || []) : [];
          ids.push(u.id);
          writeLS(DISMISS_KEY, { date: todayStr(), ids });
          btn.hidden = true; det.hidden = true;
          const undo = mk("button", "btn-ghost ub-undo", "הורד מהרצועה · בטל"); undo.type = "button";
          undo.addEventListener("click", () => {
            const c2 = readLS(DISMISS_KEY, {});
            writeLS(DISMISS_KEY, { date: todayStr(), ids: (c2.ids || []).filter((x) => x !== u.id) });
            undo.remove(); btn.hidden = false;
          });
          strip.appendChild(undo);
        });
        actRow.appendChild(demote);
        det.appendChild(actRow);
        btn.addEventListener("click", () => { det.hidden = !det.hidden; });
        strip.appendChild(btn); strip.appendChild(det);
      });
      app.appendChild(strip);
    }
    // mark promoted spotlight items so the edition below doesn't show them twice
    d._promoted = new Set(items.filter((u) => String(u.id).startsWith("sp-")).map((u) => Number(String(u.id).slice(3))));
  }

  // --- "מאז שקראת": ביקור חוזר פותח בדלתא, לא בחזרה על הבוקר.
  if (alreadyRead) {
    const since = mk("div", "since-card card");
    const bits = [];
    if (live) {
      const base = dayBase(live);
      const closedT = base.threads != null && live.threads != null && base.threads > live.threads ? base.threads - live.threads : 0;
      if (closedT) bits.push(`סגרת ${closedT} חוטים`);
      if (live.threads) bits.push(`${live.threads} חוטים פתוחים`);
      if (live.questions) bits.push(`${live.questions} שאלות`);
      if (live.actions) bits.push(`${live.actions} ממתינות לך`);
    }
    since.appendChild(mk("div", "phead", "מאז שקראת · " + fmtStamp(prevVisit.at)));
    since.appendChild(mk("div", "muted", bits.length ? bits.join(" · ") : "שקט. שום דבר חדש שדורש אותך."));
    app.appendChild(since);
  }

  // truth-stamp (19/06 fix, layer B): when was the body last rebuilt, and is it stale?
  // The daemon flags body_stale; we also recompute from age as a client-side backup,
  // so the brief can never silently show yesterday's thinking again.
  {
    const builtAt = d.display_built_at || d.body_built_at || d.generated_at;
    const hasDisp = d.display_stale === true || d.display_stale === false;
    let stale = hasDisp ? d.display_stale === true : d.body_stale === true;
    if (!stale && builtAt) {   // אימות פייבל #2: רשת-הביטחון הלקוחית רצה תמיד, גם כשיש display_stale
      const ageH = (Date.now() - new Date(builtAt).getTime()) / 3.6e6;
      if (isFinite(ageH) && ageH >= 20) stale = true;
    }
    if (builtAt || stale) {
      const stamp = mk("div", "brief-stamp" + (stale ? " stale" : ""));
      stamp.appendChild(mk("span", "bs-when", (stale ? "⚠ הגוף לא רוענן · " : "עודכן · ") + (builtAt ? fmtStamp(builtAt) : "לא ידוע")));
      if (stale) stamp.appendChild(mk("span", "bs-msg", "אמור 'בוקר טוב' לבריף מעודכן."));
      // 25/10/2026 (ע6): מה ש-applyValidOn הסתיר נאמר כאן, כדי שחסר לא ייראה כמו ריק.
      if (d._expired) stamp.appendChild(mk("span", "bs-msg", "הוסתרו " + d._expired + " פריטים שתוקפם עבר"));
      app.appendChild(stamp);
    }
  }

  // jbwv (ב): on-demand narrative refresh. Fires ONLY on press (pay-per-use).
  // The state above (greeting, counts, threads, calendar) is already live & free;
  // this rebuilds the written narrative on demand via the local daemon.
  if (!demo && onRefreshNarrative) {
    const wrap = mk("div", "brief-refresh");
    const btn = mk("button", "btn-ghost refresh-btn"); btn.type = "button";
    btn.textContent = "🔄 רענן נרטיב";
    const status = mk("span", "refresh-status muted");
    btn.addEventListener("click", () => {
      btn.disabled = true; btn.textContent = "מרענן…";
      onRefreshNarrative((msg, done) => {
        status.textContent = msg || "";
        if (done) { btn.disabled = false; btn.textContent = "🔄 רענן נרטיב"; }
      });
    });
    wrap.appendChild(btn); wrap.appendChild(status);
    app.appendChild(wrap);
  }

  // 03/10/2026 (חוזה §11): פס תקציב-ה-API (budget_warn/credit_low) הוסר מהתצוגה - נתיב ה-API מושבת, המכונה על Max. השדות נשארים בנתונים.

  // today
  // 25/10/2026 (ע6): אירוע שזמן-הסיום שלו עבר (שעון ירושלים, בזמן ההצגה) מסומן "הסתיים". יומן של יום שעבר
  // מוסתר כולו ב-applyValidOn, ובמקומו שורה אחת שאומרת זאת.
  if (d.today && d.today.length) {
    let s = sec("היום");
    const nowHM = jerHM();
    d.today.forEach((t) => {
      const past = !!(t.end && isTime(t.end) && t.valid_on === jerToday() && t.end <= nowHM);
      const c = mk("div", "card" + (past ? " past" : "")); const r = mk("div", "row"); const w = mk("div", "when");
      w.appendChild(isTime(t.when) ? mk("span", "ltr", t.when) : document.createTextNode(t.when));
      r.appendChild(w); r.appendChild(mk("div", "what", t.what + (past ? " · הסתיים" : ""))); c.appendChild(r); s.appendChild(c);
    });
    app.appendChild(s);
  } else if (d._todayExpired) {
    const s = sec("היום");
    const c = mk("div", "card"); c.appendChild(mk("p", "muted", "היומן של " + d._todayExpired + " הוסתר כי היום עבר · הבריף של היום עוד לא נבנה"));
    s.appendChild(c); app.appendChild(s);
  }

  // upcoming (heads-up: tomorrow + week ahead; all-day items like birthdays/fasts get advance notice)
  if (d.upcoming && d.upcoming.length) {
    let s = sec("קרוב · ימים הבאים");
    d.upcoming.forEach((u) => {
      const c = mk("div", "card"); const r = mk("div", "row"); const w = mk("div", "when");
      w.appendChild(isTime(u.when) ? mk("span", "ltr", u.when) : document.createTextNode(u.when || ""));
      r.appendChild(w);
      const what = mk("div", "what");
      if (u.day) what.appendChild(mk("strong", null, u.day + " "));
      what.appendChild(document.createTextNode(u.what));
      r.appendChild(what); c.appendChild(r); s.appendChild(c);
    });
    app.appendChild(s);
  }

  // --- הקופסאות החיות: סופרות, פותחות דלת, ומכריזות על מותן ("אתה משוחרר").
  {
    const lv = live || {};
    const tN = lv.threads != null ? lv.threads : (d.threads ? d.threads.length : null);
    const s = sec("הקופסאות");
    s.classList.add("sec-boxes"); // עוגן-מחלקה בלבד - ראה app.css, אפס כלל מתחת ל-900px
    const base = lv.threads != null ? dayBase(lv) : {};
    if (tN != null) s.appendChild(boxCard("חוטים ממתינים למיון", tN, base.threads, onGotoThreads, "הנול נקי · אתה משוחרר"));
    // שלב 2 (חוזה §6.6): קופסת-השאלות (stop+today) וקופסת-הפעולות (origin action) מובילות ל"שאלות אליך".
    const goAnswer = () => { location.hash = "#answer"; };
    if (lv.questions != null) s.appendChild(boxCard("שאלות פתוחות", lv.questions, base.questions, goAnswer, "אין שאלות פתוחות · הכול נסגר"));
    if (lv.actions != null) s.appendChild(boxCard("ממתינות לך", lv.actions, base.actions, goAnswer, "שום דבר לא ממתין לך"));
    if (s.childNodes.length > 1) app.appendChild(s);
  }

  // --- מהדורת הבוקר: אחרי שנקראה היא מתקפלת לתחתית כ"מהדורת היום".
  // בסוף-שבוע אין קיפול למהדורה (חוזה §5).
  const edRoot = alreadyRead && !WE ? mk("div") : app;

  // weekend edition (spec 13/07): REPLACES the weekday body, the skeleton stays.
  // 17/07: this surface never knew the field, so every Friday/Saturday it served
  // Thursday's fronts/spotlight/cards and dropped the edition on the floor.
  const hasEdition = WE && !!(d.edition && d.edition.md);
  if (WE && !hasEdition) {
    // סוף-שבוע בלי מהדורה (חוזה): כרטיס אחד במקום המהדורה.
    const s = sec("המהדורה");
    const c = mk("div", "card"); c.appendChild(mk("p", "muted", "המהדורה טרם נבנתה · נבנית ב-07:10"));
    s.appendChild(c); edRoot.appendChild(s);
  }
  if (hasEdition) {
    let s = sec(d.edition.title || "מהדורת סוף-שבוע");
    const c = mk("div", "card");
    // 01/08: קישור-הגרפים שבגוף ה-md הוא נתיב-דיסק יחסי - מת מהטלפון. כשהצינור
    // מצהיר graphsFile (נתיב OneDrive), הכפתור למטה מחליף אותו והשורה לא מרונדרת.
    const gfile = d.edition.graphsFile || null;
    mdInto(c, gfile ? String(d.edition.md).replace(/^▶\s*\*\*\[.*$/m, "") : d.edition.md);
    // 19/12 (שכבת התגובה): 💬 על כל פרק ופסקה, ומקורות לחיצים. התאריך מהקובץ, לא מהשעון.
    const edDate = ((d.edition.file || "").match(/\d{4}-\d{2}-\d{2}/) || [briefDate])[0];
    annotateEdition(c, edDate, { token, demo, date: edDate });
    s.appendChild(c);
    if (gfile && token) {
      const gb = mk("button", "card cta-card graphs-cta");
      gb.type = "button";
      gb.appendChild(mk("span", "cta-txt", "הסיכום המלא בגרפים · שני הבריפים כתמונה אחת"));
      gb.appendChild(mk("span", "cta-arrow", "←"));
      gb.addEventListener("click", () => openGraphsOverlay(token, gfile, edDate));
      s.appendChild(gb);
      s.appendChild(noteSlot("graphs:" + edDate));
    }
    s.appendChild(mk("p", "hint", "מהדורת צופים · " + (d.edition.file || "")));
    edRoot.appendChild(s);
  }


  // spotlight (מדלג על מה שכבר קודם לרצועת-החירום - מידע לא מופיע פעמיים)
  // 03/10/2026 (חוזה §פריסה): "זרקור · התובנה של היום", בטון acc; לא מוצג בסוף-שבוע.
  if (!WE && d.spotlight && d.spotlight.length) {
    const rest = d.spotlight.filter((sp, i) => !(d._promoted && d._promoted.has(i)));
    if (rest.length) {
      let s = sec("זרקור · התובנה של היום");
      rest.forEach((sp) => {
        const c = mk("div", "card"); c.style.borderInlineStart = "3px solid var(--acc)";
        const skey = "spot:" + normKey(sp.title);
        const h = mk("h2", null, sp.title); h.appendChild(noteBtn({ surface: "brief", date: briefDate, key: skey, title: normKey(sp.title), quote: sp.body || "" }));
        c.appendChild(h); c.appendChild(mk("div", "muted", sp.body)); c.appendChild(noteSlot(skey)); s.appendChild(c);
      });
      edRoot.appendChild(s);
    }
  }

  // drill-down cards
  if (!WE && d.cards && d.cards.length) {
    let s = sec("פירוט · drill-down");
    d.cards.forEach((o) => {
      const c = mk("div", "card");
      // 19/12 (שכבת התגובה): 💬 על הכרטיס. המפתח הוא הכותרת, ולכן הערה חוזרת בכל יום שהכרטיס עולה.
      const ckey = "card:" + normKey(o.title);
      const h = mk("h2", null, o.title); h.appendChild(noteBtn({ surface: "brief", date: briefDate, key: ckey, title: normKey(o.title), quote: o.head || "" }));
      c.appendChild(h); c.appendChild(mk("div", "phead", o.head)); c.appendChild(noteSlot(ckey));
      if (o.facts && o.facts.length) c.appendChild(listOf(o.facts));
      if (o.numbers && o.numbers.length) c.appendChild(detail("מספרים", listOf(o.numbers)));
      if (o.sources && o.sources.length) {
        // 19/12 (חוט mq8e): כל מקור לחיץ - נפתח גיליון עם "פתח את המקור" ו"הערה על המקור".
        const ul = mk("ul", "src-list");
        o.sources.forEach((sx) => {
          const li = mk("li");
          const a = mk("a", "src-link", String(sx)); a.href = "#"; a.setAttribute("role", "button");
          a.addEventListener("click", (e) => { e.preventDefault(); openSourceSheet(String(sx), String(sx), { token, demo, date: briefDate }); });
          li.appendChild(a); ul.appendChild(li);
        });
        c.appendChild(detail("מקורות · " + o.sources.length, ul));
      }
      if (o.next) c.appendChild(nextStepLine(o, { token, demo }));   // שלב 2 (§6.5): גלוי, לא בתוך details
      if (o.related) c.appendChild(detail("קשור", mk("div", "dtxt", o.related)));
      if (o.trigger) { const t = mk("div", "trig-line"); t.appendChild(mk("span", "tag trig", o.trigger)); c.appendChild(t); }
      s.appendChild(c);
    });
    edRoot.appendChild(s);
  }

  // שאלות אליך (שלב 2, חוזה §6.3): במקום רינדור fronts. עד 3 מ-stop+today, אותו רכיב-כרטיס כמו בעמוד #answer.
  // 05/09/2026 (אסף): לא בראש הבריף, בקופסה משלה מתחת לעבודה; הראש שמור לרצועת-החירום. fronts בנתונים לא נגעים.
  if (!WE) {
    const hq = renderHomeQuestions(qs, { token, demo, weekend: false });
    // ישיר ל-app ולא ל-edRoot: אלו מצב-חי ולא תוכן-מהדורה, ולכן לא נקברים בקיפול "מהדורת היום · כבר קראת".
    if (hq) app.appendChild(hq);
  }

  // הוכן לך (15/10/2026, הכרעת-המסילה): תשובות שהמבצע כתב לקבצי-חוט ואף משטח לא הציג.
  // הופעה כאן = נמסר; הקבלה נרשמת בבונה (decisions.jsonl kind:"delivered"), והפריט יורד למחרת.
  if (d.delivered && d.delivered.length) {
    const s = sec("הוכן לך · " + d.delivered.length);
    const c = mk("div", "card");
    // 25/10/2026: כל פריט מקבל שורת-תגובה, והצעה גם "כן, להפעיל" (deliveredReply). הצעה מסומנת כבר בכותרת המקופלת.
    const add = (x, into) => {
      const b = mk("div", "dtxt"); mdInto(b, x.answer || "");
      const box = mk("div"); box.appendChild(b); box.appendChild(deliveredReply(x, { token, demo }));
      into.appendChild(detail((x.title || x.id) + (deliveredOffer(x.answer) ? " · ממתין לתשובתך" : ""), box));
    };
    d.delivered.slice(0, 8).forEach((x) => add(x, c));
    if (d.delivered.length > 8) {
      const rest = mk("div");
      d.delivered.slice(8).forEach((x) => add(x, rest));
      c.appendChild(detail("ועוד " + (d.delivered.length - 8), rest));
    }
    s.appendChild(c); edRoot.appendChild(s);
  }

  // 03/10/2026 (חוזה §8): כדאי/לא-כדאי. בסוף-שבוע מ-weekend_dodont (מוצג לפני המייל), בחול מ-doList/dontList.
  const addDoDont = () => {
    const src = WE ? (d.weekend_dodont || {}) : d;
    if (!(src.doList || src.dontList)) return;
    if (WE && !((src.doList || []).length || (src.dontList || []).length)) return;
    let s = sec(WE ? "מה כדאי · מה לא כדאי בסוף-השבוע" : "מה כדאי · מה לא כדאי היום");
    const dd = mk("div", "dd");
    const doCol = mk("div", "col do"); doCol.appendChild(mk("h3", null, "כדאי"));
    (src.doList || []).forEach((x) => { const li = mk("li"); li.appendChild(mk("span", "mk", "↑")); li.appendChild(mk("span", null, x)); doCol.appendChild(li); });
    const dontCol = mk("div", "col dont"); dontCol.appendChild(mk("h3", null, "לא כדאי"));
    (src.dontList || []).forEach((x) => { const li = mk("li"); li.appendChild(mk("span", "mk", "×")); li.appendChild(mk("span", null, x)); dontCol.appendChild(li); });
    dd.appendChild(doCol); dd.appendChild(dontCol); s.appendChild(dd); edRoot.appendChild(s);
  };
  if (WE) addDoDont();

  // mail - דלת, לא טקסט (משוב אסף 21/07): לחיצה פותחת את התיבה עצמה.
  // 03/10/2026 (חוזה, מקטע מייל): כש-mail_state קיים - כותרת, urgent ו-awaiting בלי לחיצה, וכפתור Outlook בתחתית;
  // בלעדיו - שורת mail הקיימת.
  const openOutlook = () => window.open("https://outlook.office.com/mail/", "_blank", "noopener");
  if (d.mail_state) {
    const ms = d.mail_state;
    const urgent = ms.urgent || [], awaiting = ms.awaiting || [];
    let s = sec("מייל");
    const c = mk("div", "card mail-card");
    c.appendChild(mk("div", "phead", (ms.total_since_yesterday != null ? ms.total_since_yesterday : 0) + " נכנסו מאתמול · " + urgent.length + " דורשים פעולה"));
    if (urgent.length) {
      const ul = mk("ul", "mail-list");
      urgent.forEach((u) => {
        const li = mk("li");
        li.appendChild(mk("strong", null, u.from || ""));
        li.appendChild(document.createTextNode(" · "));
        if (u.url) { const a = mk("a", null, u.subject || ""); a.href = u.url; a.target = "_blank"; a.rel = "noopener"; li.appendChild(a); }
        else li.appendChild(document.createTextNode(u.subject || ""));
        if (u.why) li.appendChild(mk("span", "muted", " · " + u.why));
        ul.appendChild(li);
      });
      c.appendChild(ul);
    }
    if (awaiting.length) {
      c.appendChild(mk("div", "mail-sub", "ממתינים לתשובה"));
      const ul = mk("ul", "mail-list");
      awaiting.forEach((w) => {
        const li = mk("li");
        const rd = w.returned && w.reply ? String(w.reply).match(/(\d{4})-(\d{2})-(\d{2})/) : null;
        const state = w.returned ? "חזר" + (rd ? " " + rd[3] + "/" + rd[2] : "") : "ממתין " + (w.days_waiting != null ? w.days_waiting : "?") + " ימים";
        li.appendChild(mk("strong", null, w.contact || ""));
        li.appendChild(document.createTextNode(" · " + (w.subject || "") + " · "));
        li.appendChild(mk("span", w.returned ? "mail-back" : "muted", state));
        ul.appendChild(li);
      });
      c.appendChild(ul);
    }
    const ob = mk("button", "btn-ghost mail-open", "פתח ב-Outlook ←"); ob.type = "button";
    ob.addEventListener("click", openOutlook);
    c.appendChild(ob);
    s.appendChild(c); edRoot.appendChild(s);
  } else if (d.mail) {
    let s = sec("מייל");
    const c = mk("button", "card cta-card"); c.type = "button";
    c.appendChild(mk("span", "cta-txt", d.mail));
    c.appendChild(mk("span", "cta-arrow", "←"));
    c.addEventListener("click", openOutlook);
    s.appendChild(c); edRoot.appendChild(s);
  }

  // 03/10/2026 (חוזה §10): וולטים - רק שורות vault_alerts (עד 3); `vaults` הקיים לא מוצג יותר, ו-gated עבר למדדי-המכונה.
  if (d.vault_alerts && d.vault_alerts.length) {
    let s = sec("וולטים");
    const c = mk("div", "card");
    d.vault_alerts.slice(0, 3).forEach((v) => c.appendChild(mk("p", "muted", String(v))));
    s.appendChild(c); edRoot.appendChild(s);
  }

  // 03/10/2026 (חוזה §11): שירות שנפל - שורה בבית רק כשהרשימה לא ריקה. services המלא עבר למדדי-המכונה.
  if (d.services_down && d.services_down.length) {
    let s = sec("שירותים");
    const c = mk("div", "card");
    const when = d.generated_at ? new Date(d.generated_at) : null;
    const hhmm = when && isFinite(when) ? String(when.getHours()).padStart(2, "0") + ":" + String(when.getMinutes()).padStart(2, "0") : "";
    d.services_down.forEach((n) => c.appendChild(mk("p", "err-msg", "⚠ " + n + " לא עונה" + (hhmm ? " · נבדק " + hhmm : ""))));
    s.appendChild(c); edRoot.appendChild(s);
  }

  if (!WE) addDoDont();

  // the fold itself: on a revisit, the whole morning edition sits collapsed at the bottom.
  if (alreadyRead && edRoot !== app && edRoot.childNodes.length) {
    const fold = document.createElement("details");
    fold.className = "ed-fold";
    const sum = document.createElement("summary");
    sum.textContent = "מהדורת היום · כבר קראת";
    fold.appendChild(sum);
    fold.appendChild(edRoot);
    app.appendChild(fold);
  }

  // 01/09 הכרעה 4 (מדיניות-קישורים): קישור מקומי-בלבד (localhost/127/file) מת בכל
  // משטח שאינו התחנה - שם הוא מוחלף בתווית שקטה במקום שורה-מתה לוחצת.
  const LOCAL_SURFACE = ["127.0.0.1", "localhost"].includes(location.hostname);
  if (!LOCAL_SURFACE) {
    app.querySelectorAll("a[href]").forEach((a) => {
      if (/^(https?:\/\/(127\.|localhost)|file:)/.test(a.href)) {
        a.replaceWith(mk("span", "muted", a.textContent.replace(/\s*←\s*$/, "") + " · זמין בתחנה"));
      }
    });
  }

  // 01/09 הכרעה 3 (רזה-קודם): במסך צר, כל סקשן אחרי היום/קרוב מתקפל למרחיב.
  // שום מידע לא נמחק - רק הסדר. בדסקטופ הכל נשאר פרוש.
  if (!window.matchMedia("(min-width: 900px)").matches) {
    const KEEP_OPEN = new Set(["היום", "קרוב · ימים הבאים", "שאלות אליך"]);   // שלב 2: השאלות הן מה שאסף בא לענות עליו, לא מאחורי לחיצה
    if (d.mail_state) KEEP_OPEN.add("מייל");   // 03/10/2026: "מראה מה חזר ומה דחוף בלי לחיצה"
    // 03/10/2026 (ש1, אימות-עין): בסוף-שבוע המהדורה היא הגוף - פרושה, לא מאחורי לחיצה; וגם כדאי/לא-כדאי הקצר.
    if (d.weekend === true) {
      KEEP_OPEN.add(d.edition ? (d.edition.title || "מהדורת סוף-שבוע") : "המהדורה");
      KEEP_OPEN.add("מה כדאי · מה לא כדאי בסוף-השבוע");
    }
    app.querySelectorAll("section").forEach((secEl) => {
      const over = secEl.querySelector(".shead .over");
      if (!over || KEEP_OPEN.has(over.textContent)) return;
      const det = document.createElement("details");
      det.className = "fold-sec";
      const sum = document.createElement("summary");
      sum.textContent = over.textContent;
      det.appendChild(sum);
      secEl.parentNode.insertBefore(det, secEl);
      const sh = secEl.querySelector(".shead");
      if (sh) sh.remove();
      det.appendChild(secEl);
    });
  }
  // --- הופעות בלוז וג'אז (15/10/2026; 20/10 לבקשת אסף: בתחתית, לפני מדדי-המכונה, "לא כל כך גבוה").
  // נקרא אחרי לולאת הקיפול, ולכן נשאר פתוח.
  renderGigs(app, { token, demo });
  app.appendChild(mk("p", "disc", "פחות, אבל טוב יותר"));
  // תיקון לשלב 1 (שלב 2, §6.3 [פ18]): בסוף-שבוע מקטע "שאלות אליך" (exceptional בלבד) יושב במקום שבו עמד
  // "המשך מכאן", אחרי כל הבריף, ו"מדדי-המכונה" (מ-app.js) מעוגן אחריו. בחול המקטע במקומו למעלה.
  if (WE) {
    const hq = renderHomeQuestions(qs, { token, demo, weekend: true });
    if (hq) app.appendChild(hq);
  }
}

// שלב 2 (חוזה §6.5): "הצעד הבא" כשורה גלויה: טקסט + ידית (trigger ← session) + "💬 תגובה" שפותח תיבה
// ושולח decide-* verdict note על card-<sha1(title)>.
function nextStepLine(o, ctx) {
  const wrap = mk("div", "next-line");
  const top = mk("div", "nx-row");
  top.appendChild(mk("span", "nx-lbl", "הצעד הבא"));
  top.appendChild(mk("span", "nx-txt dtxt", o.next));
  wrap.appendChild(top);
  const acts = mk("div", "nx-acts");
  if (o.trigger) {
    const hb = handleButton({ kind: "session", target: o.trigger, label: "העתק משפט-המשך" }, { id: "card" }, ctx, "btn-ghost nx-handle");
    if (hb) acts.appendChild(hb);
  }
  const rb = mk("button", "btn-ghost nx-reply", "💬 תגובה"); rb.type = "button";
  const box = mk("div", "nx-box"); box.hidden = true;
  const ta = mk("textarea", "ta-remark"); ta.rows = 2; ta.placeholder = "תגובה לכרטיס…";
  const send = mk("button", "commit", "שלח"); send.type = "button";
  const done = mk("span", "locked-tag nx-done"); done.hidden = true;
  rb.addEventListener("click", () => { box.hidden = !box.hidden; if (!box.hidden) ta.focus(); });
  send.addEventListener("click", async () => {
    const note = ta.value.trim();
    if (!note) return;
    send.disabled = true;
    const id = await cardId(o.title);
    const res = ctx.demo ? { ok: true, demo: true } : await submitAnswer({ id, title: o.title, origin: "brief" }, { kind: "text", note }, ctx);
    if (!res.ok) { send.disabled = false; done.hidden = false; done.textContent = "השליחה נכשלה · " + (res.error || ""); return; }
    done.hidden = false; done.textContent = (ctx.demo ? "מצב הדגמה · " : "") + "נשלח ✓";
    ta.value = ""; box.hidden = true; send.disabled = false;
  });
  box.appendChild(ta); box.appendChild(send);
  acts.appendChild(rb);
  wrap.appendChild(acts); wrap.appendChild(box); wrap.appendChild(done);
  return wrap;
}

// 25/10/2026 (אסף, חוט 2026-10-25-0855-photo-48sy): "הוכן לך" הציג תשובה שנגמרת ב"האם להפעיל?" בלי שום
// דרך לענות מכאן, ואסף נאלץ לצלם את הבריף ולשלוח אותו כחוט. עכשיו כל פריט מקבל תגובה, והצעה מקבלת גם
// "כן, להפעיל". שניהם נוסעים בנתיב-הטלפון הקיים: decide-*.json → הקופה → answer-gate → actions.md
// owner:machine, והמבצע מטפל (עבודה שדורשת עיניים עולה ללוח עם "העתק לסשן חדש"). "כן" לבד הוא בחירה
// נקייה שהשער בולע בלי שורת-פעולה, ולכן ההערה היא משפט מלא עם שם קובץ-החוט.
const DLV_SENT_KEY = "brief-delivered-sent";
const OFFER_RE = /(?:להפעיל|לבצע|לבנות|להכין|לקבוע|לפתוח|לשלוח|אשלח|אפעיל|אבצע|אבנה|אכין|אפתח)[^.?!\n]*\?\s*$/;
export function deliveredOffer(answer) { return OFFER_RE.test(String(answer || "").trim()); }

function deliveredReply(x, ctx) {
  const wrap = mk("div", "next-line dl-line");
  const id = "dlv-" + String(x.id || "").replace(/[^A-Za-z0-9-]/g, "").slice(0, 40);
  const ref = x.file ? " · חוט " + x.file : "";
  const done = mk("span", "locked-tag nx-done");
  const prev = readLS(DLV_SENT_KEY, {})[id];
  if (prev) { done.textContent = "נשלח ✓ · " + prev.label; wrap.appendChild(done); return wrap; }
  done.hidden = true;
  const acts = mk("div", "nx-acts");
  const box = mk("div", "nx-box qc-free"); box.hidden = true;
  const ta = mk("textarea", "ta-remark ta-grow"); ta.rows = 1; ta.placeholder = "תגובה, הוראה או שאלה…";
  const grow = () => { ta.style.height = "auto"; ta.style.height = ta.scrollHeight + "px"; };
  ta.addEventListener("input", grow);
  const btns = [];
  async function send(note, label) {
    btns.forEach((b) => { b.disabled = true; });
    const res = ctx.demo ? { ok: true } : await submitAnswer({ id, title: x.title || x.id, origin: "delivered" }, { kind: "text", note: note + ref }, ctx);
    if (!res.ok) { btns.forEach((b) => { b.disabled = false; }); done.hidden = false; done.textContent = "השליחה נכשלה · " + (res.error || ""); return; }
    if (!ctx.demo) {
      const m = readLS(DLV_SENT_KEY, {}), cut = Date.now() - 14 * 864e5;
      Object.keys(m).forEach((k) => { if (!(Date.parse(m[k].at) > cut)) delete m[k]; });
      m[id] = { label, at: new Date().toISOString() }; writeLS(DLV_SENT_KEY, m);
    }
    acts.remove(); box.remove();
    done.hidden = false; done.textContent = (ctx.demo ? "מצב הדגמה · " : "") + "נשלח ✓ · " + label;
  }
  if (deliveredOffer(x.answer)) {
    const yes = mk("button", "commit dl-yes", "כן, להפעיל"); yes.type = "button";
    yes.addEventListener("click", () => send("כן, להפעיל את מה שהוצע בתשובה", "נכנס לנתיב-הפעולות"));
    btns.push(yes); wrap.appendChild(yes);
  }
  const rb = mk("button", "btn-ghost nx-reply", "💬 תגובה"); rb.type = "button";
  rb.addEventListener("click", () => { box.hidden = !box.hidden; if (!box.hidden) { grow(); ta.focus(); } });
  acts.appendChild(rb);
  const sb = mk("button", "iconbtn qc-send", "שלח"); sb.type = "button";
  sb.addEventListener("click", () => { const t = ta.value.trim(); if (t) send(t, "התגובה נכנסה לנתיב-הפעולות"); });
  btns.push(rb, sb);
  box.appendChild(ta); box.appendChild(micButton(ta)); box.appendChild(sb);
  wrap.appendChild(acts); wrap.appendChild(box); wrap.appendChild(done);
  return wrap;
}

// 03/10/2026 (חוזה §3,§11): מקטע מקופל "מדדי-המכונה" - machine_pulse, אחריו services המלא (ו-gated).
// נקרא מ-app.js אחרי "המשך מכאן" כדי שיהיה התחתון ביותר בבית.
export function renderMachineMetrics(d) {
  const wrap = mk("div", "mm-body");
  if (d.machine_pulse && d.machine_pulse.length) { const pl = mk("div", "pulse"); d.machine_pulse.forEach((x) => pl.appendChild(mk("span", null, x))); wrap.appendChild(pl); }
  if (d.services && d.services.length) {
    wrap.appendChild(mk("div", "mail-sub", "שירותים"));
    const box = mk("div", "muted");
    d.services.forEach((x, i) => { if (i) box.appendChild(document.createElement("br")); box.appendChild(document.createTextNode(x)); });
    wrap.appendChild(box);
  }
  if (d.gated && d.gated.length) d.gated.forEach((g) => wrap.appendChild(mk("p", "muted", "🔒 " + (typeof g === "string" ? g : (g.title || "")))));
  if (!wrap.childNodes.length) return null;
  const det = detail("מדדי-המכונה", wrap);
  det.className = "machine-metrics";
  return det;
}
