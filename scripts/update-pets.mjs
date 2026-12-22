// 由 GitHub Actions 定時執行（每週四中午 12:00 台灣時間，也可手動 Run workflow）：
// 1) 抓寵物清單網站主清單  2) 抓官網公告裡的新寵物（失敗就用 news_pets.json）
// 3) 合併後寫入 pet_data.js / pet_data.json  4) 有設定 Supabase 時一併同步上去
import * as cheerio from "cheerio";
import fs from "node:fs";

const PET_LIST_URL = "https://cg-originmood-dc.github.io/%E5%AF%B5%E7%89%A9%E6%B8%85%E5%96%AE/";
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
const toNum = (s) => { s = (s || "").trim(); if (s === "" || s === "-") return 0; const n = parseFloat(s); return isNaN(n) ? 0 : n; };
const strip = (s) => (s ? s.split("、").map((x) => x.trim()).filter((x) => x && x !== "攻擊" && x !== "防禦").join("、") : s);

export const IMAGES = new Map();
export const ANNOUNCE = new Map(); // 寵物名 → 公告網址
// 圖片可能用延遲載入（data-src 等），且常先放 data: 佔位圖，所以逐一檢查、跳過 data:
const pickImg = ($, scope) => {
  for (const el of $(scope).find("img").toArray()) {
    for (const a of ["data-src", "data-original", "data-lazy-src", "src"]) {
      const v = $(el).attr(a);
      if (v && !v.startsWith("data:")) return v;
    }
  }
  return null;
};
const absUrl = (src, base) => { try { return new URL(src, base).href; } catch { return null; } };

export function parseMainList(html) {
  const $ = cheerio.load(html);
  const tables = $("table").toArray();
  if (!tables.length) throw new Error("網頁裡找不到任何 <table>，網站排版可能已變更");
  let table = tables[0], max = 0;
  for (const t of tables) { const n = $(t).find("tr").length; if (n > max) { max = n; table = t; } }
  const out = [];
  $(table).find("tr").slice(1).each((i, tr) => {
    const c = $(tr).find("td,th").map((_, x) => $(x).text().trim()).get();
    if (c.length < 14) return;
    const im = pickImg($, tr);
    if (im && c[2]) IMAGES.set(c[2], absUrl(im, PET_LIST_URL));
    const ann = $(tr).find("a").toArray().find((a) => /公告/.test($(a).text()) && $(a).attr("href"));
    if (ann && c[2]) { const u = absUrl($(ann).attr("href"), PET_LIST_URL); if (u) ANNOUNCE.set(c[2], u); }
    out.push([i + 1, c[2], c[4], toNum(c[5]), toNum(c[6]), toNum(c[7]), toNum(c[8]), toNum(c[9]), 0.2, toNum(c[10]), c[12], c[13], c[3]]);
  });
  return out;
}

export function parseCards(html, base = NEWS_LIST_URL) {
  const $ = cheerio.load(html);
  const norm = (s) => (s || "").trim().replace(/[:：]$/, "").trim();
  const out = [];
  $("table").each((_, t) => {
    const n = $(t).find("td,th").map((_, c) => norm($(c).text())).get().filter(Boolean);
    if (n.length < 24 || n[0] !== "寵物名稱" || n[2] !== "能力總檔" || n[3] !== "屬性") return;
    if (n[7] !== "體力" || n[9] !== "種族" || n[11] !== "力量" || n[13] !== "技能格" || n[15] !== "防禦" || n[17] !== "初始技能" || n[19] !== "速度" || n[22] !== "魔法") return;
    const im = pickImg($, t);
    if (im) IMAGES.set(n[4], absUrl(im, base));
    out.push({ name: n[4], race: n[10], hp: toNum(n[8]), atk: toNum(n[12]), def: toNum(n[16]), agi: toNum(n[20]),
      mp: toNum(n[23]), skillSlot: toNum(n[14]), attr: n[6], skills: strip(n[21] ? `${n[18]}、${n[21]}` : n[18]), total: toNum(n[5]) });
  });
  return out;
}

async function fetchNews() {
  const html = await get(NEWS_LIST_URL);
  const links = [];
  const re = /["'(]([^"'()\s<>]*(?:NewsContent|news[-_/]?(?:content|detail|view|info))[^"'()\s<>]*)["')]/gi;
  let m;
  while ((m = re.exec(html)) && links.length < MAX_POSTS) {
    const u = new URL(m[1].replace(/&amp;/g, "&"), NEWS_LIST_URL).href;
    if (!links.includes(u)) links.push(u);
  }
  if (!links.length) throw new Error("找不到公告連結");
  const found = new Map();
  for (const l of links) {
    try { for (const p of parseCards(await get(l), l)) found.set(p.name, p); } catch (e) { console.warn("略過公告", e.message); }
  }
  return [...found.values()];
}

export function mergeNews(base, news) {
  const byName = new Map(base.map((p, i) => [p[1], i]));
  const added = [];
  let updated = 0;
  for (const np of news) {
    const row = [null, np.name, np.race, np.hp, np.atk, np.def, np.agi, np.mp, 0.2, np.skillSlot, np.attr, np.skills, "官方最新公告"];
    if (byName.has(np.name)) { const i = byName.get(np.name); row[0] = base[i][0]; base[i] = row; updated++; }
    else { base.push(row); added.push(np.name); }
  }
  return { updated, added };
}

async function pushSupabase(rows) {
  let cfg = "";
  try { cfg = fs.readFileSync("supabase-config.js", "utf8"); } catch { return console.log("沒有 supabase-config.js，略過同步"); }
  const url = (cfg.match(/const SUPABASE_URL\s*=\s*"([^"]+)"/) || [])[1];
  const key = (cfg.match(/const SUPABASE_ANON_KEY\s*=\s*"([^"]+)"/) || [])[1];
  if (!url || !key) return console.log("Supabase 未設定，略過同步");
  const recs = rows.map((p) => ({ official_id: p[0], name: p[1], race: p[2], hp: p[3], atk: p[4], def: p[5], agi: p[6], mp: p[7], bprate: p[8], skill_slot: p[9], attr: p[10], skills: p[11], source: p[12] }));
  for (let i = 0; i < recs.length; i += 500) {
    const r = await fetch(`${url}/rest/v1/pets?on_conflict=name`, {
      method: "POST",
      headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify(recs.slice(i, i + 500)),
    });
    if (!r.ok) throw new Error(`Supabase 寫入失敗 HTTP ${r.status}：${await r.text()}`);
  }
  console.log(`已同步 ${recs.length} 筆到 Supabase`);
}

async function main() {
  let pets = parseMainList(await get(PET_LIST_URL));
  if (pets.length < 100) throw new Error(`主清單只抓到 ${pets.length} 筆，疑似排版變更，已中止以免覆蓋好資料`);
  let news = [];
  try { news = await fetchNews(); console.log(`公告抓到 ${news.length} 隻`); }
  catch (e) { console.warn("公告抓取失敗，改用 news_pets.json：", e.message); }
  let saved = [];
  try { saved = JSON.parse(fs.readFileSync("news_pets.json", "utf8")); } catch {}
  const mergedNews = new Map(saved.map((p) => [p.name, p]));
  for (const p of news) mergedNews.set(p.name, p);
  fs.writeFileSync("news_pets.json", JSON.stringify([...mergedNews.values()], null, 1) + "\n");

  const r = mergeNews(pets, [...mergedNews.values()]);
  if (r.added.length) {
    const s = new Set(r.added);
    pets = pets.filter((p) => s.has(p[1])).concat(pets.filter((p) => !s.has(p[1])));
  }
  fs.writeFileSync("pet_data.json", JSON.stringify(pets));
  fs.writeFileSync("pet_data.js", "// 寵物資料庫（永恆初心版本）\nconst PET_DATA = " + JSON.stringify(pets) + ";\n");
  console.log(`共 ${pets.length} 筆；公告更新 ${r.updated}、新增 ${r.added.length}${r.added.length ? "：" + r.added.join("、") : ""}`);
  // 對還沒有圖片的寵物，改從清單頁給的「專屬公告連結」去抓公告裡的圖（同一篇公告只抓一次，每次最多 60 篇）
  let oldImgs = {};
  try { oldImgs = JSON.parse(fs.readFileSync("pet_images.json", "utf8")); } catch {}
  const have = (n) => IMAGES.has(n) || oldImgs[n];
  const todo = [...new Set(pets.filter((p) => !have(p[1]) && ANNOUNCE.has(p[1])).map((p) => ANNOUNCE.get(p[1])))].slice(0, 60);
  let okPosts = 0;
  for (const link of todo) {
    try { parseCards(await get(link), link); okPosts++; } catch (e) { console.warn("略過公告", link, e.message); }
  }
  console.log(`補圖：嘗試 ${todo.length} 篇公告，成功讀取 ${okPosts} 篇`);
  const imgs = { ...oldImgs, ...Object.fromEntries(IMAGES) };
  fs.writeFileSync("pet_images.json", JSON.stringify(imgs, null, 1) + "\n");
  console.log(`寵物圖片 ${Object.keys(imgs).length} 張`);
  await pushSupabase(pets);
}

if (process.argv[1] && process.argv[1].endsWith("update-pets.mjs")) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
