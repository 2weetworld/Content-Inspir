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
let currentFile = null;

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
  const cleaned = String(text || "").trim().replace(/^```json\s*/i,"").replace(/^```\s*/i,"").replace(/```$/,"").trim();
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

// ---------- AI CLASSIFY 1 BÀI ----------
async function classifyItem(data, file){
  const model = getGenerativeModel(ai,{model:MODEL,generationConfig:jsonConfig});

  const prompt = `Bạn là content strategist cho ${BRAND_NAME}.
Bối cảnh thương hiệu: ${INDUSTRY_CONTEXT}

Nhiệm vụ: Phân tích bài tham khảo người dùng lưu dưới đây, CHỈ dựa trên nội dung chữ và ảnh (nếu có), không đoán mò từ link.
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

Link (chỉ để tham khảo, không suy đoán nội dung từ link):
${data.url || "(Không có)"}`;

  const parts = [prompt];
  if(file){
    const base64 = await fileToBase64(file);
    parts.push({
      inlineData:{
        data: base64,
        mimeType: file.type
      }
    });
  }

  const result = await model.generateContent(parts);
  const parsed = safeJsonParse(result.response.text());

  if(!PILLARS[parsed.pillar]) parsed.pillar = "";
  if(!GOALS[parsed.goal]) parsed.goal = "";
  if(!Array.isArray(parsed.tags)) parsed.tags = [];

  return parsed;
}
// ---------- AUTO FETCH CAPTION FROM URL ----------
async function fetchTextViaReader(targetUrl){
  // Dùng r.jina.ai để đọc nội dung trang công khai (không cần CORS)
  const res = await fetch("https://r.jina.ai/http://" + targetUrl.replace(/^https?:\/\//,""));
  if(!res.ok) throw new Error("Reader HTTP " + res.status);
  return await res.text();
}

function extractMetaFromHtml(html){
  const ogDesc = html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i)?.[1]
    || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:description["']/i)?.[1];
  const ogTitle = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)?.[1];
  const desc = html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i)?.[1];
  return [ogDesc, desc, ogTitle].filter(Boolean).join("\n").trim();
}

function decodeHtmlEntities(str){
  const txt = document.createElement("textarea");
  txt.innerHTML = str;
  return txt.value;
}

async function fetchCaptionFromUrl(rawUrl){
  const url = rawUrl.trim();
  if(!/^https?:\/\//i.test(url)) throw new Error("Link không hợp lệ");

  const u = new URL(url);
  const host = u.hostname.replace(/^www\./,"");

  // 1) TikTok oEmbed (ổn định, có CORS)
  if(host.includes("tiktok.com")){
    const oembed = "https://www.tiktok.com/oembed?url=" + encodeURIComponent(url);
    const r = await fetch(oembed);
    if(r.ok){
      const j = await r.json();
      return [j.title, j.author_name ? "Tác giả: " + j.author_name : ""].filter(Boolean).join("\n");
    }
  }

  // 2) Instagram: thử bản embed/captioned
  if(host.includes("instagram.com")){
    const m = url.match(/instagram\.com\/(?:p|reel|tv)\/([A-Za-z0-9_-]+)/);
    if(m){
      const code = m[1];
      const embedUrl = `https://www.instagram.com/p/${code}/embed/captioned/`;
      // Thử reader
      try{
        const text = await fetchTextViaReader(embedUrl);
        // r.jina.ai trả markdown/text; tìm đoạn Caption
        const clean = text
          .replace(/\s+/g," ")
          .replace(/^.*?Caption\s*/i,"")
          .replace(/View on Instagram.*$/i,"")
          .trim();
        if(clean && clean.length > 8 && !/^(Instagram|Log in)/i.test(clean)){
          return clean.slice(0, 1200);
        }
      }catch(e){/* thử tiếp */}

      // Thử CORS proxy lấy HTML embed rồi đọc Caption
      try{
        const proxy = "https://api.allorigins.win/raw?url=" + encodeURIComponent(embedUrl);
        const r = await fetch(proxy);
        if(r.ok){
          const html = await r.text();
          const capMatch = html.match(/class=["'][^"']*Caption[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
          if(capMatch){
            const plain = decodeHtmlEntities(capMatch[1].replace(/<[^>]+>/g," ").replace(/\s+/g," ").trim());
            if(plain) return plain.slice(0,1200);
          }
          const meta = extractMetaFromHtml(html);
          if(meta) return decodeHtmlEntities(meta);
        }
      }catch(e){/* thử tiếp */}
    }
  }

  // 3) Threads / Pinterest / web thường: đọc og:description qua reader
  try{
    const readerText = await fetchTextViaReader(url);
    // r.jina.ai thường có dòng "Description:" hoặc trả nội dung bài
    const descLine = readerText.match(/Description:\s*(.+)/i)?.[1];
    if(descLine) return descLine.trim().slice(0,1200);
    // fallback: lấy đoạn đầu có nghĩa
    const compact = readerText.replace(/\s+/g," ").trim();
    if(compact.length > 20) return compact.slice(0,1200);
  }catch(e){/* ignore */}

  // 4) Thử proxy lấy meta HTML
  try{
    const proxy = "https://api.allorigins.win/raw?url=" + encodeURIComponent(url);
    const r = await fetch(proxy);
    if(r.ok){
      const html = await r.text();
      const meta = extractMetaFromHtml(html);
      if(meta) return decodeHtmlEntities(meta).slice(0,1200);
    }
  }catch(e){/* ignore */}

  throw new Error("Không lấy được caption tự động. Hãy copy caption và dán vào ô nội dung.");
}

$("fetchCap").onclick = async () => {
  const url = $("url").value.trim();
  if(!url){ $("msg").textContent = "Dán link trước đã."; return; }
  $("fetchCap").disabled = true;
  $("msg").textContent = "Đang lấy caption từ link...";
  try{
    const caption = await fetchCaptionFromUrl(url);
    if(caption){
      const current = $("text").value.trim();
      $("text").value = current ? current + "\n\n" + caption : caption;
      $("msg").textContent = "Đã lấy caption từ link. Kiểm tra lại rồi bấm Lưu bài.";
    }else{
      $("msg").textContent = "Không tìm thấy caption.";
    }
  }catch(err){
    $("msg").textContent = err.message;
  }
  $("fetchCap").disabled = false;
};
// ---------- SUBMIT FORM ----------
$("form").onsubmit = async (e) => {
  e.preventDefault();

  const data = {
    url: $("url").value.trim(),
    text: $("text").value.trim(),
    note: $("note").value.trim()
  };
  const file = $("img").files[0] || null;

  if(!data.url && !data.text && !file){
    $("msg").textContent = "Dán link, nội dung hoặc chọn ảnh trước.";
    return;
  }

  $("save").disabled = true;
  $("msg").textContent = editingId ? "Đang cập nhật..." : "Đang lưu...";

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
    currentFile = null;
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
      $("msg").textContent = "Đã lưu. Bấm 'Phân tích lại AI' sau khi thêm caption/ảnh nếu muốn.";
    }
  }catch(err){
    $("msg").textContent = "Chưa lưu được: " + err.message;
  }

  $("save").disabled = false;
};

// ---------- RE-CLASSIFY 1 BÀI ----------
async function reclassifyItem(item){
  $("msg").textContent = "AI đang phân tích lại bài...";
  try{
    const aiData = await classifyItem({
      url: item.url || "",
      text: item.text || "",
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

Nhiệm vụ: Phân tích xu hướng nội dung hiện tại trên các nền tảng Instagram (Reels/Carousel), TikTok, Threads, Pinterest phù hợp với ngành của ${BRAND_NAME}.
${seed ? `Từ khóa / góc ngành người dùng muốn ưu tiên quét thêm: ${seed}` : ""}

Dữ liệu các bài người dùng đã lưu gần đây (chỉ để hiểu gu và mối quan tâm của họ):
${JSON.stringify(recent)}

Trả về JSON tiếng Việt đúng cấu trúc:
{
  "headline": "Nhận định tổng quát 1-2 câu về xu hướng đáng chú ý nhất lúc này",
  "trends": [
    {
      "title": "Tên xu hướng ngắn gọn",
      "description": "Xu hướng này là gì và đang diễn ra thế nào (1-2 câu)",
      "relevance": 0-100,
      "pillar": "Chọn 1 trong: ${Object.keys(PILLARS).join(" | ")}",
      "content_angle": "Cách ${BRAND_NAME} có thể khai thác xu hướng này (ý tưởng cụ thể)",
      "sample_hook": "Gợi ý câu mở đầu / hook",
      "suggested_sources": ["2-4 nguồn/tài khoản/hashtag/loại trang nên tham khảo thêm"]
    }
  ],
  "extra_inspiration_sources": [
    {
      "name": "Tên nguồn / tài khoản / trang",
      "platform": "Instagram | TikTok | Threads | Pinterest | Web",
      "why": "Vì sao phù hợp với 2W"
    }
  ]
}

Yêu cầu:
- Sắp xếp "trends" theo relevance giảm dần (ưu tiên cao nhất lên đầu).
- Chỉ đưa ra xu hướng có căn cứ hợp lý theo bối cảnh ngành; không bịa số liệu.
- Đề xuất nguồn cảm hứng cụ thể, dễ tìm.`;

    const result = await model.generateContent(prompt);
    const parsed = safeJsonParse(result.response.text());

    if(!Array.isArray(parsed.trends)) parsed.trends = [];
    parsed.trends.sort((a,b) => (Number(b.relevance)||0) - (Number(a.relevance)||0));

    await setDoc(trendsDoc, {
      ...parsed,
      seed,
      updated: Date.now()
    });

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

  list.replaceChildren();
  sourcesBox.replaceChildren();
  headline.textContent = data?.headline || "";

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
  if(extra.length){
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

$("analyzeTrends").onclick = analyzeTrends;
$("loadTrends").onclick = loadLatestTrends;

// ---------- RENDER KHO CẢM HỨNG ----------
function updateStats(){
  const total = allItems.length;
  const fresh = allItems.filter(i => i.status === STATUS[0]).length;
  const willDo = allItems.filter(i => i.status === STATUS[1]).length;
  const done = allItems.filter(i => i.status === STATUS[2]).length;

  $("stats").innerHTML = `
    <span class="stat">Tổng: ${total}</span>
    <span class="stat">Mới lưu: ${fresh}</span>
    <span class="stat">Sẽ làm: ${willDo}</span>
    <span class="stat">Đã làm: ${done}</span>
  `;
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
        item.pillar, item.goal, item.format,
        ...(Array.isArray(item.tags) ? item.tags : [])
      ].join(" ").toLowerCase();
      if(!hay.includes(keyword)) return false;
    }
    return true;
  });

  if(statusFilter === "review"){
    const pending = allItems
      .filter(i => i.status === STATUS[0])
      .sort((a,b) => (a.created||0) - (b.created||0))
      .slice(0,3);
    list = pending;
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
    title.textContent = item.summary || item.note || (item.text ? item.text.slice(0,90) : "Chưa phân loại");
    card.append(title);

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

// ---------- SERVICE WORKER ----------
if("serviceWorker" in navigator){
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}
