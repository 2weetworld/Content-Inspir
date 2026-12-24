import {initializeApp} from "https://www.gstatic.com/firebasejs/13.5.0/firebase-app.js";
import {initializeAppCheck,ReCaptchaEnterpriseProvider} from "https://www.gstatic.com/firebasejs/13.5.0/firebase-app-check.js";
import {getAuth,GoogleAuthProvider,signInWithPopup,signOut,onAuthStateChanged} from "https://www.gstatic.com/firebasejs/13.5.0/firebase-auth.js";
import {getFirestore,collection,doc,addDoc,updateDoc,deleteDoc,onSnapshot,query,orderBy,setDoc,getDoc} from "https://www.gstatic.com/firebasejs/13.5.0/firebase-firestore.js";
import {getAI,getGenerativeModel,GoogleAIBackend} from "https://www.gstatic.com/firebasejs/13.5.0/firebase-ai.js";
import {firebaseConfig,RECAPTCHA_KEY,MY_EMAIL,MODEL,BRAND_NAME,INDUSTRY_CONTEXT} from "./config.js";

const PILLARS = {
  "Product & Sensory":"#5b9a68",
  "BTS / Craft / R&D":"#96684a",
  "Brand World & POV":"#d9a81e",
  "Lifestyle / Ritual / Aesthetic":"#d9688f",
  "Community / Social Proof / UGC":"#8a66b5",
  "Education / Guide / Objection Handling":"#4a85bd",
  "Promotion / Loyalty / Customer Care":"#cb5148"
};

const GOALS = {
  "Reach / Awareness":"Thu hút người mới biết đến 2W",
  "Interest / Engagement":"Khiến người xem tương tác, lưu, bình luận",
  "Trust / Credibility":"Chứng minh chất lượng, quy trình, câu chuyện thật",
  "Purchase / Conversion":"Thúc đẩy đặt hàng, mua thử, chốt đơn",
  "Retention":"Giữ khách quay lại, tạo thói quen",
  "Advocacy":"Khuyến khích khách kể lại, review, giới thiệu"
};

const STATUS = ["Mới lưu","Sẽ làm","Đã làm"];

const app = initializeApp(firebaseConfig);
initializeAppCheck(app,{
  provider:new ReCaptchaEnterpriseProvider(RECAPTCHA_KEY),
  isTokenAutoRefreshEnabled:true
});

const auth = getAuth(app);
const db = getFirestore(app);
const itemsCol = collection(db,"items");
const trendsDoc = doc(db,"trends","latest");

const ai = getAI(app,{backend:new GoogleAIBackend()});
const jsonConfig = {responseMimeType:"application/json"};

const $ = id => document.getElementById(id);
let allItems = [];
let editingId = null;

// ---------- SHARE TARGET ----------
const q = new URLSearchParams(location.search);
const shared = [q.get("url"),q.get("text"),q.get("title")].filter(Boolean).join("\n");
const sharedLink = shared.match(/https?:\/\/\S+/)?.[0] || "";
if(sharedLink || shared){
  $("url").value = sharedLink;
  $("text").value = shared.replace(sharedLink,"").trim();
}

// ---------- FILL SELECTS ----------
function fillSelect(el, options){
  if(!el) return;
  el.replaceChildren();
  for(const [value,label] of options){
    el.add(new Option(label,value));
  }
}

fillSelect($("fp"), [
  ["","Tất cả Pillar"],
  ...Object.keys(PILLARS).map(p=>[p,p])
]);

fillSelect($("fg"), [
  ["","Tất cả mục tiêu"],
  ...Object.keys(GOALS).map(g=>[g,g])
]);

fillSelect($("fs"), [
  ["","Tất cả trạng thái"],
  ["review","Xem lại hôm nay (3 bài cũ nhất chưa làm)"],
  ...STATUS.map(s=>[s,s])
]);

$("fp").onchange = $("fg").onchange = $("fs").onchange = render;
$("search").oninput = render;
$("resetFilters").onclick = () => {
  $("fp").value = ""; $("fg").value = ""; $("fs").value = ""; $("search").value = "";
  render();
};

// ---------- AUTH ----------
$("login").onclick = () => signInWithPopup(auth,new GoogleAuthProvider());
$("logout").onclick = () => signOut(auth);

onAuthStateChanged(auth, user => {
  const ok = user?.email === MY_EMAIL;
  $("app").hidden = !ok;
  $("login").hidden = ok;
  $("logout").hidden = !ok;

  if(ok){
    onSnapshot(
      query(itemsCol, orderBy("created","desc")),
      snapshot => {
        allItems = snapshot.docs.map(d => ({id:d.id, ...d.data()}));
        render();
        updateStats();
      },
      err => { $("msg").textContent = "Không tải được dữ liệu: " + err.message; }
    );
    loadLatestTrends();
  }
});

// ---------- HELPERS ----------
function safeJsonParse(text){
  const cleaned = String(text || "").trim()
    .replace(/^```json\s*/i,"")
    .replace(/^```\s*/i,"")
    .replace(/```$/,"")
    .trim();
  return JSON.parse(cleaned);
}

async function fileToBase64(file){
  return new Promise((resolve,reject)=>{
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

// ---------- LẤY CAPTION TỪ LINK (dùng r.jina.ai) ----------
async function fetchViaJina(targetUrl){
  const res = await fetch("https://r.jina.ai/" + targetUrl, {
    headers: { "Accept": "text/plain" }
  });
  if(!res.ok) throw new Error("Jina HTTP " + res.status);
  return await res.text();
}

function extractCaptionFromJinaMarkdown(raw){
  let body = String(raw || "");

  // 1. Chỉ lấy phần sau "Markdown Content:" nếu có
  const mIdx = body.indexOf("Markdown Content:");
  if(mIdx !== -1) body = body.slice(mIdx + "Markdown Content:".length);

  // 2. Bỏ ảnh markdown: ![alt](url)
  body = body.replace(/!\[[^\]]*\]\([^)]+\)/g, " ");

  // 3. Chuyển link markdown [text](url) -> text
  body = body.replace(/\[([^\]]+)\]\([^)]+\)/g, " $1 ");

  // 4. Bỏ phần header profile trước chữ "View profile"
  const vpIdx = body.search(/View profile/i);
  if(vpIdx !== -1){
    body = body.slice(vpIdx + "View profile".length);
  }

  // 5. Bỏ các cụm rác của Instagram embed
  body = body
    .replace(/Log in to Instagram/gi, " ")
    .replace(/View on Instagram/gi, " ")
    .replace(/Instagram post shared by @\S+/gi, " ")
    .replace(/\b\d[\d,\.]*\s*followers?\b/gi, " ")
    .replace(/\b\d[\d,\.]*\s*following\b/gi, " ")
    .replace(/\b\d[\d,\.]*\s*posts?\b/gi, " ")
    .replace(/\bCaption\b\s*:?/i, " ")
    .replace(/\s+/g, " ")
    .trim();

  // 6. Nếu đầu chuỗi còn dính @username hoặc username đứng riêng thì cắt nhẹ
  const userMatch = raw.match(/instagram\.com\/([A-Za-z0-9._]+)/i);
  if(userMatch && userMatch[1]){
    const uname = userMatch[1].replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
    body = body.replace(new RegExp("^@?" + uname + "\\s+","i"), "").trim();
  }

  return body.slice(0, 1200);
}

async function fetchCaptionFromUrl(rawUrl){
  const url = rawUrl.trim();
  if(!/^https?:\/\//i.test(url)) throw new Error("Link không hợp lệ");

  const host = new URL(url).hostname.replace(/^www\./,"");

  // TikTok oEmbed
  if(host.includes("tiktok.com")){
    try{
      const r = await fetch("https://www.tiktok.com/oembed?url=" + encodeURIComponent(url));
      if(r.ok){
        const j = await r.json();
        const txt = [j.title, j.author_name ? "Tác giả: " + j.author_name : ""].filter(Boolean).join("\n");
        if(txt) return txt.slice(0,1200);
      }
    }catch(e){}
  }

  // Instagram: đổi sang trang /embed/captioned/ rồi đọc qua Jina
  if(host.includes("instagram.com")){
    const m = url.match(/instagram\.com\/(?:p|reel|tv)\/([A-Za-z0-9_-]+)/);
    if(m){
      const embedUrl = `https://www.instagram.com/p/${m[1]}/embed/captioned/`;
      const md = await fetchViaJina(embedUrl);
      const cap = extractCaptionFromJinaMarkdown(md);
      if(cap && cap.length > 3) return cap;
    }
  }

  // Threads / Pinterest / web khác: đọc trực tiếp qua Jina
  const md = await fetchViaJina(url);
  const cap = extractCaptionFromJinaMarkdown(md);
  if(cap && cap.length > 3) return cap;

  throw new Error("Không lấy được caption tự động. Hãy copy caption và dán vào ô nội dung.");
}

let lastAutoUrl = "";
async function doFetchCaption(){
  const url = $("url").value.trim();
  if(!url){ $("msg").textContent = "Dán link trước đã."; return ""; }
  $("fetchCap").disabled = true;
  $("msg").textContent = "Đang lấy caption từ link...";
  try{
    const caption = await fetchCaptionFromUrl(url);
    if(caption){
      const current = $("text").value.trim();
      if(!current) $("text").value = caption;
      else if(!current.includes(caption.slice(0,30))) $("text").value = current + "\n\n" + caption;
      $("msg").textContent = "Đã điền caption từ link.";
      $("fetchCap").disabled = false;
      return caption;
    }
  }catch(err){
    $("msg").textContent = "Không lấy được caption tự động. Bạn copy caption dán vào ô nội dung nhé.";
  }
  $("fetchCap").disabled = false;
  return "";
}

if($("fetchCap")) $("fetchCap").onclick = doFetchCaption;

if($("url")){
  $("url").addEventListener("paste", () => setTimeout(() => {
    const url = $("url").value.trim();
    if(!url || url === lastAutoUrl) return;
    if(/^https?:\/\/(www\.)?(instagram\.com|tiktok\.com|threads\.net|pinterest\.com)/i.test(url)){
      lastAutoUrl = url;
      doFetchCaption();
    }
  }, 300));
}

// ---------- AI CLASSIFY 1 BÀI ----------
async function classifyItem(data, file){
  const model = getGenerativeModel(ai,{model:MODEL,generationConfig:jsonConfig});

  const prompt = `Bạn là content strategist cho ${BRAND_NAME}.
Bối cảnh thương hiệu: ${INDUSTRY_CONTEXT}

Nhiệm vụ: Phân tích bài tham khảo người dùng lưu dưới đây, CHỈ dựa trên nội dung chữ và ảnh (nếu có).
Trả về JSON tiếng Việt với cấu trúc:
{
  "summary": "Ý chính / thông điệp cốt lõi của bài trong 1 câu ngắn",
  "goal": "Chọn 1 trong: ${Object.keys(GOALS).join(" | ")}",
  "goal_explain": "Giải thích ngắn vì sao bài này thuộc mục tiêu đó",
  "pillar": "Chọn 1 trong: ${Object.keys(PILLARS).join(" | ")}",
  "format": "Ảnh đơn | Carousel | Video ngắn/Reel/TikTok | Story | Chữ/Blog/Thread | Khác",
  "apply": "Cách ${BRAND_NAME} có thể áp dụng ý tưởng này (cụ thể, không sao chép nguyên văn)",
  "hook_idea": "Gợi ý 1 câu mở đầu / hook ngắn",
  "tags": ["2-4 từ khóa ngắn"]
}

Nội dung bài:
${data.text || "(Không có caption, chỉ có link/ảnh)"}

Ghi chú người dùng lưu:
${data.note || "(Không có)"}

Link:
${data.url || "(Không có)"}`;

  const parts = [prompt];
  if(file){
    const base64 = await fileToBase64(file);
    parts.push({ inlineData:{ data:base64, mimeType:file.type } });
  }

  const result = await model.generateContent(parts);
  const parsed = safeJsonParse(result.response.text());

  if(!PILLARS[parsed.pillar]) parsed.pillar = "";
  if(!GOALS[parsed.goal]) parsed.goal = "";
  if(!Array.isArray(parsed.tags)) parsed.tags = [];

  return parsed;
}

// ---------- SUBMIT FORM ----------
$("form").onsubmit = async (e) => {
  e.preventDefault();

  let url = $("url").value.trim();
  let text = $("text").value.trim();
  let note = $("note").value.trim();
  const file = $("img").files[0] || null;

  if(!url && !text && !file){
    $("msg").textContent = "Dán link, nội dung hoặc chọn ảnh trước.";
    return;
  }

  $("save").disabled = true;
  $("msg").textContent = "Đang xử lý...";

  // Nếu chỉ có link mà chưa có caption -> tự lấy caption trước khi lưu
  if(url && !text && !file){
    try{
      $("msg").textContent = "Đang tự lấy caption từ link...";
      const fetched = await fetchCaptionFromUrl(url);
      if(fetched){
        text = fetched;
        $("text").value = text;
      }
    }catch(err){
      // không lấy được thì vẫn lưu link
    }
  }

  const data = { url, text, note };

  try{
    let ref;
    if(editingId){
      ref = doc(itemsCol, editingId);
      await updateDoc(ref, data);
    }else{
      ref = await addDoc(itemsCol, {
        ...data,
        status: STATUS[0],
        created: Date.now()
      });
    }

    editingId = null;
    e.target.reset();
    if(location.search) history.replaceState(null,"",location.pathname);

    if(data.text || file){
      $("msg").textContent = "Đã lưu, AI đang phân tích...";
      try{
        const aiData = await classifyItem(data, file);
        await updateDoc(ref, aiData);
        $("msg").textContent = "Đã lưu và phân loại xong.";
      }catch(err){
        $("msg").textContent = "Đã lưu nhưng AI chưa phân loại được: " + err.message;
      }
    }else{
      $("msg").textContent = "Đã lưu link. Nếu muốn AI phân tích, hãy bấm 'Phân tích lại AI' sau khi thêm caption/ảnh.";
    }

    setTimeout(() => {
      $("list")?.scrollIntoView({behavior:"smooth", block:"start"});
    }, 250);

  }catch(err){
    $("msg").textContent = "Chưa lưu được: " + err.message;
  }

  $("save").disabled = false;
};

// ---------- RE-CLASSIFY 1 BÀI ----------
async function reclassifyItem(item){
  $("msg").textContent = "AI đang phân tích lại bài...";
  try{
    let text = item.text || "";
    if(!text && item.url){
      try{
        text = await fetchCaptionFromUrl(item.url);
        if(text) await updateDoc(doc(itemsCol,item.id), { text });
      }catch(e){}
    }
    const aiData = await classifyItem({
      url: item.url || "",
      text,
      note: item.note || ""
    }, null);

    await updateDoc(doc(itemsCol,item.id), aiData);
    $("msg").textContent = "Đã phân tích lại xong.";
  }catch(err){
    $("msg").textContent = "Không phân tích lại được: " + err.message;
  }
}

// ---------- TREND RADAR ----------
async function analyzeTrends(){
  const seed = $("trendSeed").value.trim();
  $("analyzeTrends").disabled = true;
  $("trendMsg").textContent = "AI đang quét xu hướng...";

  try{
    const model = getGenerativeModel(ai,{model:MODEL,generationConfig:jsonConfig});

    const recent = allItems.slice(0,40).map(i => ({
      summary: i.summary || (i.text ? i.text.slice(0,160) : ""),
      pillar: i.pillar || "",
      goal: i.goal || "",
      note: i.note || "",
      tags: i.tags || []
    })).filter(x => x.summary || x.note);

    const prompt = `Bạn là chuyên gia trend & content strategy cho ${BRAND_NAME}.
Bối cảnh ngành: ${INDUSTRY_CONTEXT}

Nhiệm vụ: Phân tích xu hướng nội dung hiện tại trên Instagram (Reels/Carousel), TikTok, Threads, Pinterest phù hợp với ngành của ${BRAND_NAME}.
${seed ? `Từ khóa / góc ngành muốn ưu tiên: ${seed}` : ""}

Dữ liệu bài người dùng đã lưu gần đây:
${JSON.stringify(recent)}

Trả về JSON tiếng Việt đúng cấu trúc:
{
  "headline": "Nhận định tổng quát 1-2 câu về xu hướng đáng chú ý nhất",
  "trends": [
    {
      "title": "Tên xu hướng ngắn gọn",
      "description": "Xu hướng này là gì và đang diễn ra thế nào (1-2 câu)",
      "relevance": 0-100,
      "pillar": "Chọn 1 trong: ${Object.keys(PILLARS).join(" | ")}",
      "content_angle": "Cách ${BRAND_NAME} có thể khai thác xu hướng này",
      "sample_hook": "Gợi ý câu mở đầu / hook",
      "suggested_sources": ["2-4 nguồn/tài khoản/hashtag nên tham khảo thêm"]
    }
  ],
  "extra_inspiration_sources": [
    {
      "name": "Tên nguồn / tài khoản / trang",
      "platform": "Instagram | TikTok | Threads | Pinterest | Web",
      "why": "Vì sao phù hợp với 2W"
    }
  ]
}`;

    const result = await model.generateContent(prompt);
    const parsed = safeJsonParse(result.response.text());

    if(!Array.isArray(parsed.trends)) parsed.trends = [];
    parsed.trends.sort((a,b) => (Number(b.relevance)||0) - (Number(a.relevance)||0));

    await setDoc(trendsDoc, { ...parsed, seed, updated:Date.now() });
    renderTrends(parsed);
    $("trendMsg").textContent = "Đã cập nhật xu hướng.";
  }catch(err){
    $("trendMsg").textContent = "Lỗi phân tích xu hướng: " + err.message;
  }

  $("analyzeTrends").disabled = false;
}

async function loadLatestTrends(){
  try{
    const snap = await getDoc(trendsDoc);
    if(snap.exists()){
      renderTrends(snap.data());
      $("trendMsg").textContent = "Đã tải báo cáo gần nhất.";
    }else{
      $("trendMsg").textContent = "Chưa có báo cáo trend. Bấm 'Quét & phân tích xu hướng' để bắt đầu.";
    }
  }catch(err){
    $("trendMsg").textContent = "Không tải được báo cáo trend: " + err.message;
  }
}

function renderTrends(data){
  const list = $("trendList");
  const headline = $("trendHeadline");
  const sourcesBox = $("extraSources");
  if(!list) return;

  list.replaceChildren();
  if(sourcesBox) sourcesBox.replaceChildren();
  if(headline) headline.textContent = data?.headline || "";

  const trends = Array.isArray(data?.trends) ? data.trends : [];
  if(!trends.length){
    const div = document.createElement("div");
    div.className = "empty";
    div.textContent = "Chưa có xu hướng nào trong báo cáo này.";
    list.append(div);
  }

  for(const t of trends){
    const card = document.createElement("article");
    card.className = "trend-card";
    card.style.setProperty("--c", PILLARS[t.pillar] || "var(--line)");

    const score = Math.max(0, Math.min(100, Number(t.relevance) || 0));

    const title = document.createElement("h3");
    title.textContent = t.title || "Xu hướng";
    card.append(title);

    const scoreRow = document.createElement("div");
    scoreRow.className = "score";
    scoreRow.innerHTML = `<span>Độ phù hợp: ${score}%</span><div class="bar"><i style="width:${score}%"></i></div>`;
    card.append(scoreRow);

    if(t.pillar){
      const badge = document.createElement("span");
      badge.className = "badge";
      badge.textContent = t.pillar;
      card.append(badge);
    }

    const desc = document.createElement("p");
    desc.textContent = t.description || "";
    card.append(desc);

    if(t.content_angle){
      const p = document.createElement("p");
      p.innerHTML = `<strong>Góc cho 2W:</strong> `;
      p.append(document.createTextNode(t.content_angle));
      card.append(p);
    }

    if(t.sample_hook){
      const p = document.createElement("p");
      p.innerHTML = `<strong>Hook gợi ý:</strong> `;
      p.append(document.createTextNode(t.sample_hook));
      card.append(p);
    }

    if(Array.isArray(t.suggested_sources) && t.suggested_sources.length){
      const chips = document.createElement("div");
      chips.className = "chips";
      for(const s of t.suggested_sources){
        const chip = document.createElement("span");
        chip.className = "chip";
        chip.textContent = s;
        chips.append(chip);
      }
      card.append(chips);
    }

    const actions = document.createElement("div");
    actions.className = "item-actions";
    const saveBtn = document.createElement("button");
    saveBtn.className = "main";
    saveBtn.textContent = "+ Lưu trend này vào kho";
    saveBtn.onclick = () => saveTrendAsItem(t);
    actions.append(saveBtn);
    card.append(actions);

    list.append(card);
  }

  const extra = Array.isArray(data?.extra_inspiration_sources) ? data.extra_inspiration_sources : [];
  if(extra.length && sourcesBox){
    const h = document.createElement("h3");
    h.textContent = "Nguồn cảm hứng gợi ý thêm";
    sourcesBox.append(h);

    const wrap = document.createElement("div");
    wrap.className = "chips";
    for(const src of extra){
      const chip = document.createElement("span");
      chip.className = "chip";
      chip.textContent = `${src.name} (${src.platform}) – ${src.why}`;
      wrap.append(chip);
    }
    sourcesBox.append(wrap);
  }
}

async function saveTrendAsItem(trend){
  $("trendMsg").textContent = "Đang lưu trend vào kho cảm hứng...";
  try{
    await addDoc(itemsCol, {
      url: Array.isArray(trend.suggested_sources) ? trend.suggested_sources.join(", ") : "",
      text: `${trend.title}\n${trend.description || ""}\n${trend.content_angle || ""}`,
      note: `Từ Trend Radar. Hook: ${trend.sample_hook || ""}`,
      status: STATUS[0],
      created: Date.now(),
      summary: trend.title || "",
      goal: "Interest / Engagement",
      goal_explain: "Trend đang có độ phù hợp cao với ngành.",
      pillar: PILLARS[trend.pillar] ? trend.pillar : "",
      format: "Theo trend",
      apply: trend.content_angle || "",
      hook_idea: trend.sample_hook || "",
      tags: ["trend"]
    });
    $("trendMsg").textContent = "Đã lưu trend vào kho cảm hứng.";
  }catch(err){
    $("trendMsg").textContent = "Không lưu được trend: " + err.message;
  }
}

if($("analyzeTrends")) $("analyzeTrends").onclick = analyzeTrends;
if($("loadTrends")) $("loadTrends").onclick = loadLatestTrends;

// ---------- RENDER KHO CẢM HỨNG ----------
function updateStats(){
  const total = allItems.length;
  const fresh = allItems.filter(i => i.status === STATUS[0]).length;
  const willDo = allItems.filter(i => i.status === STATUS[1]).length;
  const done = allItems.filter(i => i.status === STATUS[2]).length;

  if($("stats")){
    $("stats").innerHTML = `
      <span class="stat">Tổng: ${total}</span>
      <span class="stat">Mới lưu: ${fresh}</span>
      <span class="stat">Sẽ làm: ${willDo}</span>
      <span class="stat">Đã làm: ${done}</span>
    `;
  }
}

function render(){
  const pillar = $("fp").value;
  const goal = $("fg").value;
  const statusFilter = $("fs").value;
  const keyword = $("search").value.trim().toLowerCase();

  let list = allItems.filter(item => {
    if(pillar && item.pillar !== pillar) return false;
    if(goal && item.goal !== goal) return false;
    if(statusFilter && statusFilter !== "review" && item.status !== statusFilter) return false;

    if(keyword){
      const hay = [
        item.summary, item.note, item.apply, item.text,
        item.pillar, item.goal, item.format, item.url,
        ...(Array.isArray(item.tags) ? item.tags : [])
      ].join(" ").toLowerCase();
      if(!hay.includes(keyword)) return false;
    }
    return true;
  });

  if(statusFilter === "review"){
    list = allItems
      .filter(i => i.status === STATUS[0])
      .sort((a,b) => (a.created||0) - (b.created||0))
      .slice(0,3);
  }

  const box = $("list");
  box.replaceChildren();

  if(!list.length){
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = statusFilter === "review"
      ? "Không còn bài nào ở trạng thái 'Mới lưu' để xem lại."
      : "Chưa có bài nào phù hợp bộ lọc. Thử lưu thêm hoặc xoá lọc.";
    box.append(empty);
    return;
  }

  for(const item of list){
    const card = document.createElement("article");
    card.className = "item-card";
    card.style.setProperty("--c", PILLARS[item.pillar] || "var(--line)");

    const title = document.createElement("strong");
    const shortUrl = item.url
      ? item.url.replace(/^https?:\/\/(www\.)?/,"").slice(0,60)
      : "";
    title.textContent =
      item.summary ||
      item.note ||
      (item.text ? item.text.slice(0,90) : shortUrl || "Chưa phân loại");
    card.append(title);

    if(item.url){
      const urlP = document.createElement("p");
      urlP.className = "muted";
      urlP.style.wordBreak = "break-all";
      urlP.textContent = item.url;
      card.append(urlP);
    }

    const badges = document.createElement("div");
    badges.className = "chips";
    if(item.pillar){
      const b = document.createElement("span");
      b.className = "badge";
      b.textContent = item.pillar;
      badges.append(b);
    }
    if(item.goal){
      const b = document.createElement("span");
      b.className = "badge";
      b.textContent = item.goal;
      badges.append(b);
    }
    if(item.format){
      const b = document.createElement("span");
      b.className = "badge";
      b.textContent = item.format;
      badges.append(b);
    }
    card.append(badges);

    if(item.goal_explain || item.goal){
      const p = document.createElement("p");
      p.textContent = `Mục tiêu: ${item.goal_explain || item.goal}`;
      card.append(p);
    }

    if(item.apply){
      const p = document.createElement("p");
      p.innerHTML = `<strong>Áp dụng cho 2W:</strong> `;
      p.append(document.createTextNode(item.apply));
      card.append(p);
    }

    if(item.hook_idea){
      const p = document.createElement("p");
      p.innerHTML = `<strong>Hook:</strong> `;
      p.append(document.createTextNode(item.hook_idea));
      card.append(p);
    }

    if(item.note){
      const p = document.createElement("p");
      p.innerHTML = `<strong>Lưu vì:</strong> `;
      p.append(document.createTextNode(item.note));
      card.append(p);
    }

    if(item.url && /^https?:\/\//.test(item.url)){
      const p = document.createElement("p");
      const a = document.createElement("a");
      a.href = item.url;
      a.target = "_blank";
      a.rel = "noopener";
      a.className = "source-link";
      a.textContent = "Mở bài gốc";
      p.append(a);
      card.append(p);
    }

    const actions = document.createElement("div");
    actions.className = "item-actions";

    const statusSel = document.createElement("select");
    fillSelect(statusSel, STATUS.map(s => [s,s]));
    statusSel.value = item.status || STATUS[0];
    statusSel.onchange = () => updateDoc(doc(itemsCol,item.id),{status:statusSel.value});
    actions.append(statusSel);

    const copyBtn = document.createElement("button");
    copyBtn.textContent = "Sao chép brief";
    copyBtn.onclick = async () => {
      const brief = [
        `Ý chính: ${item.summary || ""}`,
        `Pillar: ${item.pillar || ""}`,
        `Mục tiêu: ${item.goal || ""} ${item.goal_explain ? "- " + item.goal_explain : ""}`,
        `Format: ${item.format || ""}`,
        `Áp dụng cho 2W: ${item.apply || ""}`,
        item.hook_idea ? `Hook: ${item.hook_idea}` : "",
        `Lưu vì: ${item.note || ""}`,
        `Nguồn: ${item.url || ""}`
      ].filter(Boolean).join("\n");

      try{
        await navigator.clipboard.writeText(brief);
        $("msg").textContent = "Đã sao chép brief, dán vào kế hoạch nội dung được.";
      }catch{
        $("msg").textContent = "Không sao chép được tự động, hãy bôi đen và copy thủ công.";
      }
    };
    actions.append(copyBtn);

    const reBtn = document.createElement("button");
    reBtn.textContent = "Phân tích lại AI";
    reBtn.onclick = () => reclassifyItem(item);
    actions.append(reBtn);

    const editBtn = document.createElement("button");
    editBtn.textContent = "Sửa";
    editBtn.onclick = () => {
      editingId = item.id;
      $("url").value = item.url || "";
      $("text").value = item.text || "";
      $("note").value = item.note || "";
      window.scrollTo({top: 0, behavior:"smooth"});
      $("msg").textContent = "Đang sửa bài. Bấm 'Lưu bài' để cập nhật.";
    };
    actions.append(editBtn);

    const delBtn = document.createElement("button");
    delBtn.className = "danger";
    delBtn.textContent = "Xoá";
    delBtn.onclick = async () => {
      if(!confirm("Xoá bài này khỏi kho cảm hứng?")) return;
      await deleteDoc(doc(itemsCol,item.id));
    };
    actions.append(delBtn);

    card.append(actions);
    box.append(card);
  }
}

if("serviceWorker" in navigator){
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}
