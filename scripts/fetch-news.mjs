// 由 GitHub Actions 執行：抓官網「最新資訊」公告裡的寵物資料，寫入 news_pets.json
import * as cheerio from "cheerio";
import fs from "node:fs";

const NEWS_LIST_URL = "https://cg.originmood.com/news.html";
const MAX_POSTS = 15;
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

async function get(url) {
  const r = await fetch(url, { headers: { "User-Agent": UA, "Accept-Language": "zh-TW,zh;q=0.9" } });
  const t = await r.text();
  if (!r.ok) throw new Error(`HTTP ${r.status} ${url}`);
  if (/5xx-error-landing|cf-error-details/i.test(t) && t.length < 20000) throw new Error(`Cloudflare 錯誤頁 ${url}`);
  return t;
}
const toNum = (s) => { const n = parseFloat((s || "").trim()); return isNaN(n) ? 0 : n; };
const strip = (s) => (s ? s.split("、").map((x) => x.trim()).filter((x) => x && x !== "攻擊" && x !== "防禦").join("、") : s);

function parseCards(html) {
  const $ = cheerio.load(html);
  const norm = (s) => (s || "").trim().replace(/[:：]$/, "").trim();
  const out = [];
  $("table").each((_, t) => {
    const n = $(t).find("td,th").map((_, c) => norm($(c).text())).get().filter(Boolean);
    if (n.length < 24 || n[0] !== "寵物名稱" || n[2] !== "能力總檔" || n[3] !== "屬性") return;
    if (n[7] !== "體力" || n[9] !== "種族" || n[11] !== "力量" || n[13] !== "技能格" || n[15] !== "防禦" || n[17] !== "初始技能" || n[19] !== "速度" || n[22] !== "魔法") return;
    const skills = strip(n[21] ? `${n[18]}、${n[21]}` : n[18]);
    out.push({ name: n[4], race: n[10], hp: toNum(n[8]), atk: toNum(n[12]), def: toNum(n[16]), agi: toNum(n[20]),
      mp: toNum(n[23]), skillSlot: toNum(n[14]), attr: n[6], skills, total: toNum(n[5]) });
  });
  return out;
}

const html = await get(NEWS_LIST_URL);
const links = [];
const re = /["'(]([^"'()\s<>]*(?:NewsContent|news[-_/]?(?:content|detail|view|info))[^"'()\s<>]*)["')]/gi;
let m;
while ((m = re.exec(html)) && links.length < MAX_POSTS) {
  const u = new URL(m[1].replace(/&amp;/g, "&"), NEWS_LIST_URL).href;
  if (!links.includes(u)) links.push(u);
}
if (!links.length) throw new Error("找不到公告連結，頁面開頭：" + html.replace(/\s+/g, " ").slice(0, 300));

const found = new Map();
for (const l of links) {
  try { for (const p of parseCards(await get(l))) found.set(p.name, p); }
  catch (e) { console.warn("略過", e.message); }
}
// 與舊資料合併（新抓到的優先），避免舊公告滾出列表後資料消失
let old = [];
try { old = JSON.parse(fs.readFileSync("news_pets.json", "utf8")); } catch {}
const merged = new Map(old.map((p) => [p.name, p]));
for (const [k, v] of found) merged.set(k, v);
fs.writeFileSync("news_pets.json", JSON.stringify([...merged.values()], null, 1) + "\n");
console.log(`公告連結 ${links.length} 個，本次抓到 ${found.size} 隻，累計 ${merged.size} 隻`);
