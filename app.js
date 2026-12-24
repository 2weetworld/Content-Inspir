import {initializeApp} from "https://www.gstatic.com/firebasejs/13.5.0/firebase-app.js";
import {initializeAppCheck,ReCaptchaEnterpriseProvider} from "https://www.gstatic.com/firebasejs/13.5.0/firebase-app-check.js";
import {getAuth,GoogleAuthProvider,signInWithPopup,signOut,onAuthStateChanged} from "https://www.gstatic.com/firebasejs/13.5.0/firebase-auth.js";
import {getFirestore,collection,doc,addDoc,updateDoc,deleteDoc,onSnapshot,query,orderBy,setDoc,getDoc} from "https://www.gstatic.com/firebasejs/13.5.0/firebase-firestore.js";
import {getAI,getGenerativeModel,GoogleAIBackend} from "https://www.gstatic.com/firebasejs/13.5.0/firebase-ai.js";
import {firebaseConfig,RECAPTCHA_KEY,MY_EMAIL,MODEL} from "./config.js";

/* =========================================================
   1. HẰNG SỐ & DANH MỤC CHUẨN THEO NOTION 2W
   ========================================================= */

const PILLARS = {
  "Product & Sensory":"#5b9a68",
  "BTS / Craft / R&D":"#96684a",
  "Education, Guide & Objection Handling":"#4a85bd",
  "Brand World & POV":"#d9a81e",
  "Lifestyle / Ritual / Aesthetic":"#d9688f",
  "Community, Social Proof & UGC":"#8a66b5",
  "Promotion, Loyalty & Customer Care":"#cb5148"
};
const PILLAR_KEYS = Object.keys(PILLARS);

const DEFAULT_MIX = {
  "Product & Sensory": 35,
  "BTS / Craft / R&D": 20,
  "Education, Guide & Objection Handling": 15,
  "Brand World & POV": 10,
  "Lifestyle / Ritual / Aesthetic": 7,
  "Community, Social Proof & UGC": 5,
  "Promotion, Loyalty & Customer Care": 5
};

const GOALS = [
  "Reach / Awareness",
  "Interest / Engagement",
  "Trust / Credibility",
  "Purchase / Conversion",
  "Retention",
  "Advocacy"
];

const FORMATS = [
  "Ảnh đơn",
  "Carousel",
  "Video ngắn / Reel / TikTok",
  "Story",
  "Chữ / Blog / Thread",
  "Khác"
];

const ANGLES = [
  "Logic + Data",
  "Uy tín",
  "Ẩn dụ (metaphor)",
  "Copy math",
  "Storytelling"
];

const FORMULAS = [
  "PAS",
  "AIDA",
  "BAS",
  "Story → Problem → Solution → Social Proof → Action",
  "Educate",
  "Handle objection"
];

const HOOK_TYPES = [
  "Câu hỏi",
  "Thú nhận / kể thật",
  "So sánh / đối lập",
  "Con số / dữ kiện",
  "Cảnh gây tò mò",
  "Câu chuyện"
];

const MODEL_CANDIDATES = [...new Set([
  MODEL,
  "gemini-4-hydrogen",
  "gemini-3.8-flash",
  "gemini-3.5-flash-lite"
].filter(Boolean))];

/* =========================================================
   2. KHỞI TẠO FIREBASE & BIẾN TOÀN CỤC
   ========================================================= */

const app = initializeApp(firebaseConfig);
initializeAppCheck(app,{
  provider:new ReCaptchaEnterpriseProvider(RECAPTCHA_KEY),
  isTokenAutoRefreshEnabled:true
});
const auth = getAuth(app);
const db = getFirestore(app);
const itemsCol = collection(db,"items");
const ai = getAI(app,{backend:new GoogleAIBackend()});
const jsonConfig = {responseMimeType:"application/json"};

const $ = id => document.getElementById(id);

let allItems = [];
let editingId = null;
let contentMasterText = "";
let mixTargets = {};
let currentBriefItem = null;
let realtimeTrendsData = []; // Lưu danh sách trend thực tế từ Google Trends

/* =========================================================
   3. TIỆN ÍCH: TOAST, ESCAPE, JSON, ẢNH
   ========================================================= */

function showToast(text, isError = false, ms = 5000){
  let box = document.getElementById("appToast");
  if(!box){
    box = document.createElement("div");
    box.id = "appToast";
    box.style.cssText = `
      position:fixed; right:16px; bottom:16px; z-index:9999;
      max-width:380px; padding:12px 14px; border-radius:12px;
      font-size:13px; font-weight:600; box-shadow:0 6px 24px rgba(0,0,0,.25);
      background:#3b1f2b; color:#fff; line-height:1.45; white-space:pre-wrap;
    `;
    document.body.append(box);
  }
  box.textContent = text;
  box.style.background = isError ? "#cb5148" : "#3b1f2b";
  box.style.display = "block";
  clearTimeout(box._t);
  if(ms > 0){
    box._t = setTimeout(()=>{ box.style.display = "none"; }, ms);
  }
}

function escapeHtml(s){
  return String(s||"").replace(/[&<>"']/g, m=>({
    "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"
  }[m]));
}

function safeJson(text){
  const raw = String(text||"").trim();
  if(!raw) throw new Error("AI trả về nội dung rỗng.");

  let s = raw
    .replace(/^```json\s*/i,"")
    .replace(/^```\s*/i,"")
    .replace(/```$/,"")
    .trim();

  const first = s.indexOf("{");
  const last = s.lastIndexOf("}");
  if(first !== -1 && last !== -1 && last > first){
    s = s.slice(first, last + 1);
  }

  try{
    return JSON.parse(s);
  }catch(err){
    console.error("JSON lỗi. Nội dung gốc:", raw);
    throw new Error("AI trả JSON không hợp lệ: " + err.message);
  }
}

function fillSelect(el, options){
  if(!el) return;
  el.replaceChildren();
  for(const [v,l] of options) el.add(new Option(l,v));
}

function compressImage(file, maxDim=560, quality=0.72){
  return new Promise((resolve,reject)=>{
    const img = new Image();
    const reader = new FileReader();
    reader.onload = ()=>{
      img.onload = ()=>{
        let {width:w, height:h} = img;
        if(w > h && w > maxDim){ h = Math.round(h * maxDim / w); w = maxDim; }
        else if(h >= w && h > maxDim){ w = Math.round(w * maxDim / h); h = maxDim; }
        const canvas = document.createElement("canvas");
        canvas.width = w; canvas.height = h;
        canvas.getContext("2d").drawImage(img,0,0,w,h);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.onerror = reject;
      img.src = reader.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function masterContext(){
  return contentMasterText
    ? `Content Master của thương hiệu 2weet World:\n${contentMasterText}`
    : `Thương hiệu: 2weet World – tiệm cookies thủ công mẻ nhỏ ở Quận 6, TP.HCM. Bột ủ lạnh 18h, nướng tối đa 18 cái/ngày. Cookie mềm, ngọt dịu, không ngấy. Phong cách gần gũi, chân thật, nâng niu. Không dùng claim "healthy", "ít đường", "free-from", "guilt-free".`;
}

/* =========================================================
   4. GỌI AI AN TOÀN (FALLBACK MODEL + FALLBACK KHÔNG ẢNH)
   ========================================================= */

async function callGemini(prompt, thumbDataUrl = "", expectJson = true){
  const parts = [prompt];
  if(thumbDataUrl){
    parts.push({ inlineData:{ data: thumbDataUrl.split(",")[1], mimeType:"image/jpeg" } });
  }

  let lastErr = null;

  for(const modelName of MODEL_CANDIDATES){
    if(thumbDataUrl){
      try{
        const model = getGenerativeModel(ai,{
          model: modelName,
          generationConfig: expectJson ? jsonConfig : {}
        });
        const res = await model.generateContent(parts);
        const txt = res?.response?.text?.();
        if(txt) return txt;
      }catch(err){
        lastErr = err;
        console.warn(`[AI] ${modelName} có ảnh lỗi, thử không ảnh...`, err.message);
      }
    }

    try{
      const model = getGenerativeModel(ai,{
        model: modelName,
        generationConfig: expectJson ? jsonConfig : {}
      });
      const res = await model.generateContent([prompt]);
      const txt = res?.response?.text?.();
      if(txt) return txt;
    }catch(err){
      lastErr = err;
      console.warn(`[AI] ${modelName} lỗi:`, err.message);
    }
  }

  throw new Error(lastErr?.message || "Không gọi được Gemini. Hãy kiểm tra MODEL trong config.js hoặc bật Firebase AI Logic.");
}

/* =========================================================
   5. TABS, BỘ LỌC, ĐĂNG NHẬP, CẤU HÌNH
   ========================================================= */

document.querySelectorAll(".tab").forEach(btn=>{
  btn.onclick = ()=>{
    document.querySelectorAll(".tab").forEach(b=>b.classList.remove("active"));
    btn.classList.add("active");
    const tab = btn.dataset.tab;
    $("tab-vault").hidden = tab !== "vault";
    $("tab-trend").hidden = tab !== "trend";
    $("tab-mix").hidden = tab !== "mix";
    $("tab-settings").hidden = tab !== "settings";
    if(tab === "mix") renderMix();
  };
});

fillSelect($("fp"), [["","Tất cả Pillar"], ...PILLAR_KEYS.map(p=>[p,p])]);
fillSelect($("fg"), [["","Tất cả Mục tiêu"], ...GOALS.map(g=>[g,g])]);

$("fp").onchange = $("fg").onchange = $("fn").onchange = render;
$("search").oninput = render;
$("resetFilters").onclick = ()=>{
  $("fp").value=""; $("fg").value=""; $("fn").value=""; $("search").value="";
  render();
};

$("login").onclick = ()=> signInWithPopup(auth,new GoogleAuthProvider());
$("logout").onclick = ()=> signOut(auth);

onAuthStateChanged(auth, user=>{
  const ok = user?.email === MY_EMAIL;
  $("app").hidden = !ok;
  $("login").hidden = ok;
  $("logout").hidden = !ok;

  if(ok){
    onSnapshot(
      query(itemsCol, orderBy("created","desc")),
      snap=>{
        allItems = snap.docs.map(d=>({id:d.id, ...d.data()}));
        render();
        updateStats();
        renderMix();
      },
      err=> showToast("Không tải được dữ liệu: " + err.message, true, 8000)
    );
    loadConfigs();
    loadLatestTrends();
  }
});

async function loadConfigs(){
  try{
    const master = await getDoc(doc(db,"config","content_master"));
    if(master.exists()){
      contentMasterText = master.data().text || "";
      $("contentMaster").value = contentMasterText;
    }
    const mix = await getDoc(doc(db,"config","mix_target"));
    if(mix.exists() && mix.data().targets){
      mixTargets = mix.data().targets;
    }else{
      mixTargets = { ...DEFAULT_MIX };
    }
    renderMix();
  }catch(err){
    console.warn("loadConfigs", err);
  }
}

$("saveMaster").onclick = async ()=>{
  $("masterMsg").textContent = "Đang lưu...";
  try{
    contentMasterText = $("contentMaster").value.trim();
    await setDoc(doc(db,"config","content_master"), {
      text: contentMasterText,
      updated: Date.now()
    });
    $("masterMsg").textContent = "Đã lưu Content Master.";
    showToast("Đã lưu Content Master.");
  }catch(err){
    $("masterMsg").textContent = "Lỗi: " + err.message;
    showToast("Lỗi lưu Content Master: " + err.message, true);
  }
};

/* =========================================================
   6. FORM LƯU CẢM HỨNG
   ========================================================= */

$("img").onchange = async ()=>{
  const file = $("img").files[0];
  const prev = $("imgPreview");
  if(!file){ prev.style.display = "none"; prev.src = ""; return; }
  try{
    const dataUrl = await compressImage(file);
    prev.src = dataUrl;
    prev.style.display = "block";
  }catch(e){ prev.style.display = "none"; }
};

$("cancelEdit").onclick = ()=>{
  editingId = null;
  $("form").reset();
  $("imgPreview").style.display = "none";
  $("formTitle").textContent = "Thêm cảm hứng";
  $("cancelEdit").hidden = true;
  $("msg").textContent = "";
};

$("form").onsubmit = async (e)=>{
  e.preventDefault();

  const url = $("url").value.trim();
  const text = $("text").value.trim();
  const note = $("note").value.trim();
  const file = $("img").files[0] || null;
  const manualPillar = $("manualPillar").value;
  const manualGoal = $("manualGoal").value;

  if(!url && !text && !note && !file){
    $("msg").textContent = "Dán link, caption, ghi chú hoặc chọn ảnh trước.";
    return;
  }

  $("save").disabled = true;
  $("msg").textContent = "Đang lưu...";
  showToast("Đang lưu cảm hứng...", false, 0);

  let thumb = "";
  if(file){
    try{ thumb = await compressImage(file); }catch(err){ console.warn(err); }
  }

  const payload = { url, text, note };
  if(thumb) payload.thumb = thumb;
  if(manualPillar) payload.pillar = manualPillar;
  if(manualGoal) payload.goal = manualGoal;

  try{
    let ref;
    if(editingId){
      ref = doc(itemsCol, editingId);
      await updateDoc(ref, payload);
    }else{
      ref = await addDoc(itemsCol, {
        ...payload,
        created: Date.now(),
        sent_to_notion: false
      });
    }

    editingId = null;
    e.target.reset();
    $("imgPreview").style.display = "none";
    $("cancelEdit").hidden = true;
    $("formTitle").textContent = "Thêm cảm hứng";

    if(text || thumb){
      $("msg").textContent = "Đã lưu. AI đang phân tích...";
      showToast("Đã lưu. AI đang phân tích...", false, 0);
      try{
        const aiData = await classifyItem({url, text, note}, thumb);
        if(manualPillar) aiData.pillar = manualPillar;
        if(manualGoal) aiData.goal = manualGoal;
        await updateDoc(ref, aiData);
        $("msg").textContent = "Đã lưu và phân loại xong.";
        showToast("✅ Đã lưu và phân loại xong.");
      }catch(err){
        $("msg").textContent = "Đã lưu nhưng AI chưa phân loại được: " + err.message;
        showToast("❌ AI chưa phân loại được: " + err.message, true, 8000);
      }
    }else{
      $("msg").textContent = "Đã lưu. Thêm caption/ảnh rồi bấm 'Phân tích lại AI' nếu muốn.";
      showToast("Đã lưu cảm hứng.");
    }
  }catch(err){
    $("msg").textContent = "Chưa lưu được: " + err.message;
    showToast("❌ Chưa lưu được: " + err.message, true, 8000);
  }

  $("save").disabled = false;
};

/* =========================================================
   7. AI PHÂN LOẠI
   ========================================================= */

async function classifyItem(data, thumb){
  const prompt = `Bạn là content strategist cho 2weet World.
${masterContext()}
Lưu ý bắt buộc: Không dùng các từ "healthy", "ít đường", "guilt-free", "free-from" vì 2W đã bỏ các claim này từ 13/12. Nếu bài gốc nhắc tới, ghi chú rõ đó là claim không áp dụng cho 2W.

Phân tích bài tham khảo người dùng lưu dưới đây (dựa trên caption và ảnh nếu có). Trả về JSON tiếng Việt:
{
  "summary": "Tóm tắt ý chính 1 câu ngắn",
  "pillar": "Chọn 1 trong: ${PILLAR_KEYS.join(" | ")}",
  "pillar_reason": "1 câu ngắn vì sao xếp vào pillar này",
  "goal": "Chọn 1 trong: ${GOALS.join(" | ")}",
  "goal_reason": "1 câu ngắn vì sao thuộc mục tiêu này",
  "format": "Chọn 1 trong: ${FORMATS.join(" | ")}",
  "visual_vibe": "Mô tả ngắn phong cách trình bày/thị giác gợi ý cho 2W: màu sắc, bố cục, ánh sáng, đạo cụ, kiểu ảnh (1-2 câu)"
}

Caption / nội dung:
${data.text || "(Không có caption, chỉ có ảnh/link)"}

Ghi chú:
${data.note || "(Không có)"}

Link:
${data.url || "(Không có)"}`;

  const raw = await callGemini(prompt, thumb, true);
  const parsed = safeJson(raw);

  if(!PILLARS[parsed.pillar]) parsed.pillar = "";
  if(!GOALS.includes(parsed.goal)) parsed.goal = "";
  if(!FORMATS.includes(parsed.format)) parsed.format = "";
  if(!parsed.pillar_reason) parsed.pillar_reason = "";
  if(!parsed.goal_reason) parsed.goal_reason = "";
  if(!parsed.visual_vibe) parsed.visual_vibe = "";

  return parsed;
}

async function reclassify(item, btn){
  const oldText = btn ? btn.textContent : "";
  if(btn){ btn.disabled = true; btn.textContent = "⏳ Đang phân tích..."; }
  $("msg").textContent = "AI đang phân tích lại...";
  showToast("⏳ AI đang phân tích lại bài...", false, 0);

  try{
    const aiData = await classifyItem({
      url: item.url || "",
      text: item.text || "",
      note: item.note || ""
    }, item.thumb || "");
    await updateDoc(doc(itemsCol,item.id), aiData);
    $("msg").textContent = "Đã phân tích lại.";
    showToast("✅ Đã phân tích lại xong.");
  }catch(err){
    $("msg").textContent = "Không phân tích lại được: " + err.message;
    showToast("❌ Không phân tích lại được: " + err.message, true, 8000);
    console.error(err);
  }finally{
    if(btn){ btn.disabled = false; btn.textContent = oldText; }
  }
}

/* =========================================================
   8. AI QUICK BRIEF (CỘNG SỰ Ý TƯỞNG CHO 2W)
   ========================================================= */

async function generateQuickBrief(item){
  const today = new Date().toLocaleDateString("vi-VN");

  const prompt = `Bạn là Content Strategist cho 2weet World.
${masterContext()}
Hôm nay là: ${today}.

BỐI CẢNH QUAN TRỌNG:
- Người dùng lưu cảm hứng (có thể chỉ có link hoặc tiêu đề, chưa chắc có đủ caption/ảnh).
- Mục tiêu KHÔNG phải sao chép bài gốc 1:1, mà là lấy tinh thần/cảm hứng để sáng tạo nội dung phù hợp với 2weet World.
- Vì vậy, bạn ĐƯỢC PHÉP chủ động đề xuất góc kể, bối cảnh, đạo cụ, ánh sáng, cách trình bày mang gu 2W. Không cần cố bám sát nguồn gốc.

NGUYÊN TẮC:
1. GIỌNG VĂN: Ấm áp, thật thà, giàu hình ảnh nhưng KHÔNG SẾN. Tránh lặp lại cùng một từ cảm xúc (khoảng lặng, dịu dàng, vỗ về, bình yên...) quá 1 lần. Ưu tiên chi tiết cụ thể (âm thanh bẻ bánh, texture mềm ẩm, mùi bơ...). CTA mềm, không xưng "em", không giục mua.
2. KHÔNG dùng claim "healthy / ít đường / free-from / guilt-free".
3. CTA THEO PILLAR:
   - Pillar Lifestyle / Ritual / Aesthetic hoặc Brand World & POV: CTA ưu tiên lưu bài, share, xem bio, lưu cho dịp sau. Nếu vẫn muốn CTA chốt đơn thì ghi chú vào "cta_note".
   - Pillar Product / Promotion / Purchase: CTA mềm kiểu nhắn tin đặt trước, xem menu.
4. CHECKLIST: Chỉ gồm tư liệu/đạo cụ/góc chụp/hình ảnh cần chuẩn bị. KHÔNG đưa việc vận hành (kiểm tra giờ đặt, chốt đơn, nhắn khách, đăng bài) vào checklist.
5. BẰNG CHỨNG & CÔNG THỨC:
   - Nếu công thức có bước Social Proof nhưng dữ liệu đầu vào chưa có feedback thật, hãy gợi ý trong "bang_chung_goi_y" rằng 2W cần xin feedback/ảnh thật nào, và ghi cảnh báo ngắn ở "formula_warning" (hoặc đề xuất công thức thay thế không cần Social Proof).
6. THỜI ĐIỂM: Nếu cảm hứng gắn dịp lễ đã qua/quá gần so với hôm nay, ghi chú cách xoay hướng phù hợp vào "timing_note".

Trả về JSON tiếng Việt:
{
  "muc_tieu": {
    "who": "Viết cho ai, awareness level nào (1 câu)",
    "goal": "CTA dẫn khách đi đâu: mua / nhắn tin / lưu lại / theo dõi",
    "objection": "1 objection thường gặp phù hợp nhất mà bài này giải quyết",
    "luan_diem": "1 niềm tin duy nhất cần cài vào đầu khách"
  },
  "angle": "Chọn đúng 1 trong: ${ANGLES.join(" | ")}",
  "cong_thuc": "Chọn đúng 1 trong: ${FORMULAS.join(" | ")}",
  "formula_warning": "Cảnh báo ngắn nếu công thức cần bằng chứng chưa có, hoặc để trống",
  "nguyen_lieu": {
    "tep_kh": "Tệp KH 20/80 liên quan (Minh Anh / Gia Hân / người mua quà...)",
    "noi_dau": "Nỗi đau (bề mặt -> cảm xúc -> hệ quả sâu)",
    "uoc_mo": "Ước mơ (bề mặt -> cảm xúc -> tương lai)",
    "y_tuong_2w": "Cách chuyển tinh thần cảm hứng này thành nội dung riêng của 2W",
    "bang_chung_goi_y": "2W nên chuẩn bị bằng chứng/chi tiết gì (feedback thật, cận texture, hậu trường...) hoặc 'Chưa cần bằng chứng'",
    "san_pham": "Sản phẩm/tính năng liên quan (bánh lẻ 29k, Duo 55k, Signature 99k, ủ lạnh 18h, mẻ nhỏ 18 cái/ngày, lời nhắn viết tay)",
    "tone": "Tone of voice ngắn gọn phù hợp bài này"
  },
  "visual_cue": "Gợi ý triển khai hình ảnh cho 2W: bố cục, tông màu, ánh sáng, đạo cụ, kiểu chữ (2-3 câu)",
  "hooks": [
    {
      "type": "Chọn 1 trong: ${HOOK_TYPES.join(" | ")}",
      "text": "Câu hook cụ thể"
    }
  ],
  "cta": "CTA mềm đúng giọng 2W và khớp Pillar/Goal",
  "cta_note": "Ghi chú nếu CTA là chủ đích bán hàng dù Pillar lifestyle, hoặc để trống",
  "checklist": ["Chỉ tư liệu/đạo cụ/góc chụp"],
  "timing_note": "Cảnh báo mùa vụ/ngày đăng hoặc gợi ý xoay hướng, hoặc để trống"
}

Yêu cầu thêm:
- 3 hook phải khác loại nhau.
- Giá/số liệu chỉ dùng dữ liệu 2W ở trên.

Cảm hứng đầu vào:
- Tóm tắt: ${item.summary || ""}
- Format: ${item.format || "Không rõ"}
- Pillar: ${item.pillar || ""}
- Mục tiêu: ${item.goal || ""}
- Visual vibe: ${item.visual_vibe || ""}
- Có ảnh thumbnail: ${item.thumb ? "Có" : "Không"}
- Caption gốc (nếu có): ${(item.text || "").slice(0,900)}
- Ghi chú: ${item.note || ""}`;

  const raw = await callGemini(prompt, item.thumb || "", true);
  const parsed = safeJson(raw);

  if(!parsed.muc_tieu) parsed.muc_tieu = {};
  if(!parsed.nguyen_lieu) parsed.nguyen_lieu = {};
  if(!Array.isArray(parsed.hooks)) parsed.hooks = [];
  if(!Array.isArray(parsed.checklist)) parsed.checklist = [];

  parsed.formula_warning = parsed.formula_warning || "";
  parsed.cta_note = parsed.cta_note || "";
  parsed.timing_note = parsed.timing_note || "";

  parsed.hooks = parsed.hooks.map(h=>{
    if(typeof h === "string") return { type: "Câu hỏi", text: h };
    return { type: h.type || "Câu chuyện", text: h.text || "" };
  });

  return parsed;
}

function isNewBrief(b){
  return b && (b.muc_tieu || b.nguyen_lieu);
}

/* =========================================================
   9. XUẤT MARKDOWN & RAW INPUT CHO NOTION
   ========================================================= */

function briefToMarkdown(item, b){
  if(!b) return "";

  if(!isNewBrief(b)){
    const lines = [];
    lines.push(`# Quick Brief – ${item.summary || "Cảm hứng 2W"}`);
    lines.push(`**Pillar:** ${item.pillar || "—"} | **Mục tiêu:** ${item.goal || "—"}`);
    lines.push("");
    lines.push(`## Insight`);
    lines.push(b.insight || "—");
    lines.push("");
    lines.push(`## Góc kể cho 2W`);
    lines.push(b.angle_2w || "—");
    lines.push("");
    lines.push(`## Cách trình bày (Visual Cue)`);
    lines.push(b.visual_cue || "—");
    lines.push("");
    lines.push(`## 3 Hook gợi ý`);
    (b.hooks || []).forEach((h,i)=>{
      const text = typeof h === "string" ? h : (h.text || "");
      const type = typeof h === "string" ? "" : (h.type ? `[${h.type}] ` : "");
      lines.push(`${i+1}. ${type}${text}`);
    });
    lines.push("");
    lines.push(`## CTA`);
    lines.push(b.cta || "—");
    lines.push("");
    lines.push(`## Checklist tư liệu cần chuẩn bị`);
    (b.checklist || []).forEach(c=> lines.push(`- [ ] ${c}`));
    if(item.url) lines.push(`\n**Link gốc:** ${item.url}`);
    return lines.join("\n");
  }

  const L = [];
  L.push(`# Quick Brief – ${item.summary || "Cảm hứng 2W"}`);
  L.push(`**Pillar:** ${item.pillar || "—"} | **Mục tiêu:** ${item.goal || "—"} | **Format:** ${item.format || "—"}`);
  if(item.url) L.push(`**Nguồn:** ${item.url}`);
  L.push("");

  if(b.timing_note) L.push(`> ⚠️ **Thời điểm:** ${b.timing_note}\n`);
  if(b.formula_warning) L.push(`> ⚠️ **Công thức:** ${b.formula_warning}\n`);
  if(b.cta_note) L.push(`> 📝 **Ghi chú CTA:** ${b.cta_note}\n`);

  L.push(`## 1. Mục tiêu`);
  L.push(`- **Who:** ${b.muc_tieu?.who || "—"}`);
  L.push(`- **Goal:** ${b.muc_tieu?.goal || "—"}`);
  L.push(`- **Objection giải quyết:** ${b.muc_tieu?.objection || "—"}`);
  L.push(`- **Luận điểm duy nhất:** ${b.muc_tieu?.luan_diem || "—"}`);
  L.push("");

  L.push(`## 2. Chọn angle & công thức trình bày`);
  L.push(`- **Angle:** ${b.angle || "—"}`);
  L.push(`- **Công thức:** ${b.cong_thuc || "—"}`);
  L.push("");

  L.push(`## 3. Sơ chế nguyên liệu`);
  L.push(`- **Tệp KH 20/80:** ${b.nguyen_lieu?.tep_kh || "—"}`);
  L.push(`- **Nỗi đau:** ${b.nguyen_lieu?.noi_dau || "—"}`);
  L.push(`- **Ước mơ:** ${b.nguyen_lieu?.uoc_mo || "—"}`);
  L.push(`- **Ý tưởng cho 2W:** ${b.nguyen_lieu?.y_tuong_2w || b.nguyen_lieu?.ly_le || "—"}`);
  L.push(`- **Bằng chứng gợi ý:** ${b.nguyen_lieu?.bang_chung_goi_y || b.nguyen_lieu?.luan_diem_cung_co || "—"}`);
  L.push(`- **Sản phẩm/tính năng:** ${b.nguyen_lieu?.san_pham || "—"}`);
  L.push(`- **Tone of voice:** ${b.nguyen_lieu?.tone || "—"}`);
  L.push("");

  L.push(`## 4. Gợi ý triển khai hình ảnh (Visual Cue)`);
  L.push(b.visual_cue || "—");
  L.push("");

  L.push(`## 5. Gợi ý Hook theo loại`);
  if(Array.isArray(b.hooks) && b.hooks.length){
    b.hooks.forEach((h, idx)=>{
      if(typeof h === "string") L.push(`${idx+1}. ${h}`);
      else L.push(`${idx+1}. **[${h.type || "Hook"}]** ${h.text || ""}`);
    });
  }else{
    L.push("—");
  }
  L.push("");

  L.push(`## 6. CTA gợi ý`);
  L.push(b.cta || "—");
  L.push("");

  if(Array.isArray(b.checklist) && b.checklist.length){
    L.push(`## Checklist tư liệu cần chuẩn bị`);
    b.checklist.forEach(c=> L.push(`- [ ] ${c}`));
    L.push("");
  }

  if(item.note){
    L.push(`## Ghi chú cá nhân`);
    L.push(item.note);
  }

  return L.join("\n");
}

function briefToRawInput(item, b){
  if(!b) return "";

  if(!isNewBrief(b)){
    return [
      "[NGUYÊN LIỆU AI]",
      `Tóm tắt: ${item.summary || "—"}`,
      `Insight: ${b.insight || "—"}`,
      `Góc 2W: ${b.angle_2w || "—"}`,
      `Visual: ${b.visual_cue || "—"}`,
      "Hook:",
      ...(b.hooks || []).map((h,i)=>{
        const text = typeof h === "string" ? h : (h.text || "");
        const type = typeof h === "string" ? "" : (h.type ? `[${h.type}] ` : "");
        return `- Hook ${i+1}: ${type}${text}`;
      }),
      `CTA: ${b.cta || "—"}`,
      "Checklist:",
      ...(b.checklist || []).map(c => `- ${c}`)
    ].join("\n");
  }

  const firstHook = (b.hooks && b.hooks[0])
    ? `[${b.hooks[0].type || "Hook"}] ${b.hooks[0].text || ""}`
    : "—";

  const L = [];
  L.push("=== THUỘC TÍNH NOTION (copy nhanh) ===");
  L.push(`Pillar: ${item.pillar || "—"}`);
  L.push(`Purpose / Goal: ${item.goal || b.muc_tieu?.goal || "—"}`);
  L.push(`Hook chọn (gợi ý 1): ${firstHook}`);
  L.push(`CTA chọn: ${b.cta || "—"}`);
  L.push(`Nguồn: ${item.url || "—"}`);
  L.push("");

  L.push("=== Ý TƯỞNG & NGUYÊN LIỆU (dán vào toggle) ===");
  if(b.timing_note) L.push(`[LƯU Ý THỜI ĐIỂM] ${b.timing_note}`);
  if(b.formula_warning) L.push(`[LƯU Ý CÔNG THỨC] ${b.formula_warning}`);
  if(b.cta_note) L.push(`[GHI CHÚ CTA] ${b.cta_note}`);
  if(b.timing_note || b.formula_warning || b.cta_note) L.push("");

  L.push("[MỤC TIÊU]");
  L.push(`Who: ${b.muc_tieu?.who || "—"}`);
  L.push(`Goal: ${b.muc_tieu?.goal || "—"}`);
  L.push(`Objection giải quyết: ${b.muc_tieu?.objection || "—"}`);
  L.push(`Luận điểm duy nhất: ${b.muc_tieu?.luan_diem || "—"}`);
  L.push("");

  L.push("[ANGLE & CÔNG THỨC]");
  L.push(`Angle: ${b.angle || "—"}`);
  L.push(`Công thức: ${b.cong_thuc || "—"}`);
  L.push("");

  L.push("[NGUYÊN LIỆU]");
  L.push(`Tệp KH 20/80: ${b.nguyen_lieu?.tep_kh || "—"}`);
  L.push(`Nỗi đau: ${b.nguyen_lieu?.noi_dau || "—"}`);
  L.push(`Ước mơ: ${b.nguyen_lieu?.uoc_mo || "—"}`);
  L.push(`Ý tưởng cho 2W: ${b.nguyen_lieu?.y_tuong_2w || b.nguyen_lieu?.ly_le || "—"}`);
  L.push(`Bằng chứng gợi ý: ${b.nguyen_lieu?.bang_chung_goi_y || b.nguyen_lieu?.luan_diem_cung_co || "—"}`);
  L.push(`Sản phẩm/tính năng: ${b.nguyen_lieu?.san_pham || "—"}`);
  L.push(`Tone of voice: ${b.nguyen_lieu?.tone || "—"}`);
  L.push("");

  L.push("[VISUAL CUE CHO 2W]");
  L.push(b.visual_cue || "—");
  L.push("");

  L.push("[HOOK GỢI Ý]");
  (b.hooks || []).forEach((h,i)=>{
    L.push(`- Hook ${i+1} [${h.type || "Hook"}]: ${h.text || ""}`);
  });
  L.push("");

  L.push(`[CTA] ${b.cta || "—"}`);
  L.push("");

  L.push("[CHECKLIST TƯ LIỆU]");
  (b.checklist || []).forEach(c => L.push(`- ${c}`));
  if(item.note){
    L.push("");
    L.push(`[GHI CHÚ CÁ NHÂN] ${item.note}`);
  }
  return L.join("\n");
}

/* =========================================================
   10. MODAL BRIEF & TẠO BRIEF
   ========================================================= */

function openBriefModal(item, brief){
  currentBriefItem = item;
  $("briefTitle").textContent = "Quick Brief – " + (item.summary || "Cảm hứng");
  const body = $("briefBody");
  body.replaceChildren();

  const pre = document.createElement("div");
  pre.className = "mono";
  pre.style.maxHeight = "60vh";
  pre.style.overflow = "auto";
  pre.textContent = briefToMarkdown(item, brief);
  body.append(pre);

  let rawBtn = $("copyRawInput");
  if(!rawBtn){
    rawBtn = document.createElement("button");
    rawBtn.id = "copyRawInput";
    rawBtn.className = "ghost";
    rawBtn.textContent = "Copy nguyên liệu (không tiêu đề)";
    $("copyBriefMd").after(rawBtn);
  }
  rawBtn.onclick = async ()=>{
    if(!currentBriefItem || !currentBriefItem.quick_brief) return;
    const raw = briefToRawInput(currentBriefItem, currentBriefItem.quick_brief);
    try{
      await navigator.clipboard.writeText(raw);
      $("briefCopyMsg").textContent = "Đã copy nguyên liệu. Dán vào toggle trong template Notion.";
    }catch(e){
      $("briefCopyMsg").textContent = "Không copy tự động được.";
    }
  };

  let regenBtn = $("regenBriefBtn");
  if(!regenBtn){
    regenBtn = document.createElement("button");
    regenBtn.id = "regenBriefBtn";
    regenBtn.className = "ghost";
    regenBtn.textContent = "Tạo lại Brief";
    $("copyRawInput").after(regenBtn);
  }
  regenBtn.onclick = ()=>{
    const target = currentBriefItem;
    $("briefDlg").close();
    createOrOpenBrief(target, true, null);
  };

  $("briefCopyMsg").textContent = "";
  if(!$("briefDlg").open) $("briefDlg").showModal();
}

$("briefClose").onclick = ()=> $("briefDlg").close();

$("copyBriefMd").onclick = async ()=>{
  if(!currentBriefItem || !currentBriefItem.quick_brief) return;
  const md = briefToMarkdown(currentBriefItem, currentBriefItem.quick_brief);
  try{
    await navigator.clipboard.writeText(md);
    $("briefCopyMsg").textContent = "Đã copy Markdown đầy đủ.";
  }catch(e){
    $("briefCopyMsg").textContent = "Không copy tự động được.";
  }
};

async function createOrOpenBrief(item, forceRegenerate = false, btn = null){
  if(item.quick_brief && !forceRegenerate){
    openBriefModal(item, item.quick_brief);
    return;
  }

  const oldText = btn ? btn.textContent : "";
  if(btn){ btn.disabled = true; btn.textContent = "⏳ AI đang viết Brief..."; }
  $("msg").textContent = forceRegenerate ? "AI đang tạo lại Quick Brief..." : "AI đang tạo Quick Brief...";
  showToast("⏳ AI đang viết Quick Brief, đợi chút...", false, 0);

  try{
    const brief = await generateQuickBrief(item);
    await updateDoc(doc(itemsCol, item.id), { quick_brief: brief });
    item.quick_brief = brief;
    openBriefModal(item, brief);
    $("msg").textContent = "Đã tạo Quick Brief.";
    showToast("✅ Đã tạo Quick Brief xong.");
  }catch(err){
    $("msg").textContent = "Không tạo được Quick Brief: " + err.message;
    showToast("❌ Không tạo được Quick Brief: " + err.message, true, 10000);
    console.error("Lỗi Quick Brief:", err);
  }finally{
    if(btn){ btn.disabled = false; btn.textContent = oldText; }
  }
}

/* =========================================================
   10A. GOOGLE TRENDS RSS THỰC TẾ (MIỄN PHÍ)
   ========================================================= */

async function fetchTrendsRSSXml(geo = "VN"){
  const rssUrl = `https://trends.google.com/trending/rss?geo=${encodeURIComponent(geo)}`;
  const sources = [
    // 1. File do GitHub Actions tải sẵn (cùng trang web nên không bị CORS)
    `./trends/${encodeURIComponent(geo)}.xml?t=${Date.now()}`,
    // 2. Dự phòng: proxy miễn phí (có thể chập chờn)
    `https://api.allorigins.win/raw?url=${encodeURIComponent(rssUrl)}`,
    `https://api.cors.lol/?url=${encodeURIComponent(rssUrl)}`,
    `https://corsproxy.io/?url=${encodeURIComponent(rssUrl)}`
  ];

  for(const url of sources){
    try{
      // Bỏ qua nguồn nào quá 8 giây không trả lời
      const res = await fetch(url, { cache:"no-store", signal:AbortSignal.timeout(8000) });
      if(res.ok){
        const txt = await res.text();
        if(txt.includes("<rss")) return txt;
      }
      console.warn("Nguồn không dùng được:", url, res.status);
    }catch(e){ console.warn("Nguồn lỗi:", url, e.message); }
  }

  throw new Error("Không tải được Google Trends RSS từ file có sẵn lẫn các proxy.");
}

function parseTrendsRSS(xmlText){
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, "text/xml");
  const items = Array.from(doc.getElementsByTagName("item"));

  return items.map(item=>{
    const title = item.getElementsByTagName("title")?.[0]?.textContent?.trim() || "";
    let traffic = "";
    let pubDate = "";

    // ht:approx_traffic thường có namespace
    for(const child of Array.from(item.children)){
      const local = child.localName || child.nodeName;
      if(local === "approx_traffic") traffic = child.textContent.trim();
      if(local === "pubDate") pubDate = child.textContent.trim();
    }

    const newsTitles = [];
    const newsUrls = [];
    for(const child of Array.from(item.getElementsByTagName("*"))){
      const local = child.localName || child.nodeName;
      if(local === "news_item_title") newsTitles.push(child.textContent.trim());
      if(local === "news_item_url") newsUrls.push(child.textContent.trim());
    }

    return { title, traffic, pubDate, newsTitles, newsUrls };
  }).filter(x => x.title);
}

async function loadRealtimeTrends(){
  const geo = $("trendGeo").value || "VN";
  $("fetchRealtimeTrends").disabled = true;
  $("realtimeMsg").textContent = "Đang tải Google Trends thực tế...";
  showToast("⏳ Đang tải Google Trends...", false, 0);

  try{
    const xml = await fetchTrendsRSSXml(geo);
    realtimeTrendsData = parseTrendsRSS(xml);
    renderRealtimeTrends();
    $("realtimeMsg").textContent = `Đã tải ${realtimeTrendsData.length} chủ đề đang trend tại ${geo}. Bấm vào từng thẻ để thêm vào ô từ khóa.`;
    showToast(`✅ Đã tải ${realtimeTrendsData.length} trend thực tế (${geo}).`);
    if(realtimeTrendsData.length){
      $("useRealtimeForAI").hidden = false;
    }
  }catch(err){
    $("realtimeMsg").textContent = "Lỗi tải trend thực tế: " + err.message;
    showToast("❌ Lỗi tải trend thực tế: " + err.message, true, 8000);
  }

  $("fetchRealtimeTrends").disabled = false;
}

function addSeedText(txt){
  const cur = $("trendSeed").value.trim();
  if(!txt) return;
  if(cur.toLowerCase().includes(txt.toLowerCase())) return;
  $("trendSeed").value = cur ? cur + ", " + txt : txt;
}

function renderRealtimeTrends(){
  const box = $("realtimeList");
  box.replaceChildren();

  if(!realtimeTrendsData.length){
    const div = document.createElement("div");
    div.className = "empty";
    div.textContent = "Chưa có dữ liệu trend thực tế.";
    box.append(div);
    return;
  }

  realtimeTrendsData.forEach((t, idx)=>{
    const card = document.createElement("div");
    card.className = "realtime-item";

    const top = document.createElement("div");
    top.className = "row";
    top.style.justifyContent = "space-between";

    const title = document.createElement("strong");
    title.textContent = `${idx+1}. ${t.title}`;
    top.append(title);

    if(t.traffic){
      const b = document.createElement("span");
      b.className = "badge";
      b.textContent = t.traffic;
      top.append(b);
    }
    card.append(top);

    if(t.newsTitles && t.newsTitles.length){
      const news = document.createElement("div");
      news.className = "muted";
      news.textContent = "Tin liên quan: " + t.newsTitles.slice(0,2).join(" • ");
      card.append(news);
    }

    const actions = document.createElement("div");
    actions.className = "row";
    actions.style.marginTop = "4px";

    const addBtn = document.createElement("button");
    addBtn.type = "button";
    addBtn.className = "ghost small";
    addBtn.textContent = "+ Thêm vào từ khóa";
    addBtn.onclick = ()=>{
      addSeedText(t.title);
      showToast(`Đã thêm "${t.title}" vào ô từ khóa.`);
    };
    actions.append(addBtn);

    if(t.newsUrls && t.newsUrls[0]){
      const a = document.createElement("a");
      a.href = t.newsUrls[0];
      a.target = "_blank";
      a.rel = "noopener";
      a.className = "muted";
      a.textContent = "Đọc tin ↗";
      actions.append(a);
    }

    card.append(actions);
    box.append(card);
  });
}

if($("fetchRealtimeTrends")) $("fetchRealtimeTrends").onclick = loadRealtimeTrends;

if($("useRealtimeForAI")){
  $("useRealtimeForAI").onclick = ()=>{
    if(!realtimeTrendsData.length) return;
    const allTitles = realtimeTrendsData.map(t=>t.title).join(", ");
    addSeedText(allTitles);
    showToast("Đã đưa toàn bộ trend thực tế vào ô từ khóa. Bấm 'Quét xu hướng' để AI phân tích.");
    $("analyzeTrends").scrollIntoView({behavior:"smooth", block:"center"});
  };
}

/* =========================================================
   10B. TREND RADAR AI (KẾT HỢP TREND THỰC TẾ)
   ========================================================= */

async function analyzeTrends(){
  const seed = $("trendSeed").value.trim();
  $("analyzeTrends").disabled = true;
  $("trendMsg").textContent = "AI đang quét xu hướng...";
  showToast("⏳ AI đang quét xu hướng...", false, 0);

  try{
    const today = new Date().toLocaleDateString("vi-VN");

    const recent = allItems.slice(0,40).map(i => ({
      summary: i.summary || (i.text ? i.text.slice(0,160) : ""),
      pillar: i.pillar || "",
      goal: i.goal || "",
      note: i.note || "",
      tags: i.tags || []
    })).filter(x => x.summary || x.note);

    const realtimeSummary = realtimeTrendsData.length
      ? realtimeTrendsData.slice(0,15).map(t => ({
          topic: t.title,
          traffic: t.traffic || "",
          sample_news: (t.newsTitles || []).slice(0,1)
        }))
      : [];

    const prompt = `Bạn là chuyên gia trend & content strategy cho 2weet World.
${masterContext()}
Hôm nay là: ${today}.

Nhiệm vụ: Phân tích xu hướng nội dung phù hợp với ngành cookies thủ công của 2weet World.
${seed ? `Từ khóa / góc ngành / dịp người dùng muốn ưu tiên: ${seed}` : ""}

Dữ liệu 1 – Các bài người dùng đã lưu gần đây (gu cá nhân của họ):
${JSON.stringify(recent)}

Dữ liệu 2 – Các chủ đề đang TREND THỰC TẾ ngoài cộng đồng hôm nay (Google Trends):
${realtimeSummary.length ? JSON.stringify(realtimeSummary) : "(Chưa có dữ liệu trend thực tế)"}

Yêu cầu kết nối cộng đồng:
- Nếu có Dữ liệu 2, hãy ưu tiên xem trend thực tế nào có thể bắt nhịp một cách tự nhiên với 2weet World (cookies, quà tặng, nghi thức tự thưởng, cuối năm, thời tiết, tâm trạng giới trẻ/văn phòng...) và chỉ rõ cách chuyển hóa để không bị gượng ép.
- Trend nào hoàn toàn không liên quan thì bỏ qua hoặc chỉ lấy tinh thần.
- Không bịa số liệu; nếu không chắc về một xu hướng cụ thể thì ghi rõ là gợi ý định hướng.

Trả về JSON tiếng Việt đúng cấu trúc:
{
  "headline": "Nhận định tổng quát 1-2 câu về xu hướng đáng chú ý nhất (kết hợp gu cá nhân + trend cộng đồng)",
  "trends": [
    {
      "title": "Tên xu hướng ngắn gọn",
      "description": "Xu hướng này là gì và đang diễn ra thế nào (1-2 câu)",
      "relevance": 0-100,
      "lifecycle": "Đang lên (Emerging) | Đang nóng (Peak) | Đã bão hòa (Late)",
      "seasonal_timing": "Thời điểm nên bung / mùa vụ phù hợp (vd: Tết, 8/3, cuối tuần, mùa cưới...) hoặc 'Quanh năm'",
      "community_bridge": "Cầu nối với cộng đồng / trend thực tế (nếu có), hoặc 'Từ gu nội tại của 2W'",
      "pillar": "Chọn 1 trong: ${PILLAR_KEYS.join(" | ")}",
      "content_angle": "Cách 2weet World có thể khai thác xu hướng này (ý tưởng cụ thể)",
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

Yêu cầu thêm:
- Sắp xếp "trends" theo relevance giảm dần.
- Không gợi ý các claim "healthy / free-from / ít đường".`;

    const raw = await callGemini(prompt, "", true);
    const parsed = safeJson(raw);

    if(!Array.isArray(parsed.trends)) parsed.trends = [];
    parsed.trends.sort((a,b) => (Number(b.relevance)||0) - (Number(a.relevance)||0));

    await setDoc(doc(db,"config","trend_radar_latest"), {
      ...parsed,
      seed,
      used_realtime_count: realtimeTrendsData.length,
      updated: Date.now()
    });

    renderTrends(parsed);
    $("trendMsg").textContent = "Đã cập nhật xu hướng.";
    showToast("✅ Đã cập nhật Trend Radar.");
  }catch(err){
    $("trendMsg").textContent = "Lỗi phân tích xu hướng: " + err.message;
    showToast("❌ Lỗi phân tích xu hướng: " + err.message, true, 8000);
  }

  $("analyzeTrends").disabled = false;
}

async function loadLatestTrends(){
  try{
    const snap = await getDoc(doc(db,"config","trend_radar_latest"));
    if(snap.exists()){
      renderTrends(snap.data());
      $("trendMsg").textContent = "Đã tải báo cáo đã lưu gần nhất.";
    }else{
      $("trendMsg").textContent = "Chưa có báo cáo trend. Bấm 'Quét xu hướng' để bắt đầu.";
    }
  }catch(err){
    console.warn("loadLatestTrends", err);
  }
}

function renderTrends(data){
  const list = $("trendList");
  const headline = $("trendHeadline");
  const sourcesBox = $("extraSources");
  if(!list) return;

  list.replaceChildren();
  if(sourcesBox) sourcesBox.replaceChildren();

  if(data?.headline){
    headline.style.display = "block";
    headline.textContent = data.headline;
  }else{
    headline.style.display = "none";
  }

  const trends = Array.isArray(data?.trends) ? data.trends : [];
  if(!trends.length){
    const div = document.createElement("div");
    div.className = "empty";
    div.textContent = "Chưa có xu hướng nào trong báo cáo này.";
    list.append(div);
    return;
  }

  for(const t of trends){
    const card = document.createElement("article");
    card.className = "item-card";
    card.style.setProperty("--c", PILLARS[t.pillar] || "var(--line)");

    const score = Math.max(0, Math.min(100, Number(t.relevance) || 0));

    const title = document.createElement("strong");
    title.className = "title";
    title.textContent = t.title || "Xu hướng";
    card.append(title);

    const scoreRow = document.createElement("div");
    scoreRow.className = "score";
    scoreRow.innerHTML = `<span>Độ phù hợp: ${score}%</span><div class="score-bar"><i style="width:${score}%"></i></div>`;
    card.append(scoreRow);

    const badges = document.createElement("div");
    badges.className = "chips";
    if(t.pillar){
      const b = document.createElement("span");
      b.className = "badge";
      b.style.borderColor = PILLARS[t.pillar] || "var(--line)";
      b.textContent = t.pillar;
      badges.append(b);
    }
    if(t.lifecycle){
      const b = document.createElement("span");
      b.className = "badge";
      b.textContent = "Vòng đời: " + t.lifecycle;
      badges.append(b);
    }
    if(t.seasonal_timing){
      const b = document.createElement("span");
      b.className = "badge";
      b.textContent = "Thời điểm: " + t.seasonal_timing;
      badges.append(b);
    }
    card.append(badges);

    if(t.community_bridge){
      const cb = document.createElement("div");
      cb.className = "vibe";
      cb.innerHTML = `<strong>Cầu nối cộng đồng:</strong> `;
      cb.append(document.createTextNode(t.community_bridge));
      card.append(cb);
    }

    if(t.description){
      const desc = document.createElement("p");
      desc.style.margin = "4px 0";
      desc.textContent = t.description;
      card.append(desc);
    }

    if(t.content_angle){
      const p = document.createElement("div");
      p.className = "vibe";
      p.innerHTML = `<strong>Góc cho 2W:</strong> `;
      p.append(document.createTextNode(t.content_angle));
      card.append(p);
    }

    if(t.sample_hook){
      const p = document.createElement("div");
      p.className = "muted";
      p.innerHTML = `<strong>Hook gợi ý:</strong> `;
      p.append(document.createTextNode(t.sample_hook));
      card.append(p);
    }

    if(Array.isArray(t.suggested_sources) && t.suggested_sources.length){
      const chips = document.createElement("div");
      chips.className = "chips";
      for(const s of t.suggested_sources){
        const chip = document.createElement("span");
        chip.className = "badge";
        chip.textContent = s;
        chips.append(chip);
      }
      card.append(chips);
    }

    const actions = document.createElement("div");
    actions.className = "item-actions";
    const saveBtn = document.createElement("button");
    saveBtn.className = "main small";
    saveBtn.textContent = "+ Lưu trend vào kho";
    saveBtn.onclick = () => saveTrendToVault(t);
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
    wrap.style.marginTop = "6px";
    for(const src of extra){
      const chip = document.createElement("span");
      chip.className = "badge";
      chip.textContent = `${src.name} (${src.platform}) – ${src.why}`;
      wrap.append(chip);
    }
    sourcesBox.append(wrap);
  }
}

async function saveTrendToVault(trend){
  $("trendMsg").textContent = "Đang lưu trend vào kho cảm hứng...";
  try{
    await addDoc(itemsCol, {
      url: Array.isArray(trend.suggested_sources) ? trend.suggested_sources.join(", ") : "",
      text: `${trend.title || ""}\n${trend.description || ""}\n${trend.content_angle || ""}`,
      note: `Từ Trend Radar. Thời điểm: ${trend.seasonal_timing || "—"}. Hook: ${trend.sample_hook || ""}`,
      status: "Mới lưu",
      created: Date.now(),
      sent_to_notion: false,
      summary: trend.title || "",
      goal: "Interest / Engagement",
      goal_reason: "Xu hướng đang có độ phù hợp cao với ngành.",
      pillar: PILLARS[trend.pillar] ? trend.pillar : "",
      format: "Theo trend",
      visual_vibe: trend.description || "",
      apply: trend.content_angle || "",
      hook_idea: trend.sample_hook || "",
      tags: ["trend"]
    });
    $("trendMsg").textContent = "Đã lưu trend vào kho cảm hứng.";
    showToast("✅ Đã lưu trend vào kho cảm hứng.");
  }catch(err){
    $("trendMsg").textContent = "Không lưu được trend: " + err.message;
    showToast("❌ Không lưu được trend: " + err.message, true, 8000);
  }
}

if($("analyzeTrends")) $("analyzeTrends").onclick = analyzeTrends;
if($("loadTrends")) $("loadTrends").onclick = loadLatestTrends;

/* =========================================================
   11. RENDER KHO CẢM HỨNG
   ========================================================= */

function updateStats(){
  const total = allItems.length;
  const withBrief = allItems.filter(i=>i.quick_brief).length;
  const sent = allItems.filter(i=>i.sent_to_notion).length;
  $("stats").innerHTML = `
    <span class="stat">Tổng: ${total}</span>
    <span class="stat">Có Brief: ${withBrief}</span>
    <span class="stat">Đã đưa Notion: ${sent}</span>
  `;
}

function render(){
  const p = $("fp").value;
  const g = $("fg").value;
  const n = $("fn").value;
  const kw = $("search").value.trim().toLowerCase();

  const list = allItems.filter(item=>{
    if(p && item.pillar !== p) return false;
    if(g && item.goal !== g) return false;
    if(n === "yes" && !item.sent_to_notion) return false;
    if(n === "no" && item.sent_to_notion) return false;
    if(kw){
      const hay = [
        item.summary, item.visual_vibe, item.note, item.text,
        item.pillar, item.goal, item.url, item.pillar_reason, item.goal_reason
      ].join(" ").toLowerCase();
      if(!hay.includes(kw)) return false;
    }
    return true;
  });

  const box = $("list");
  box.replaceChildren();

  if(!list.length){
    const div = document.createElement("div");
    div.className = "empty";
    div.textContent = "Chưa có cảm hứng nào phù hợp. Thử thêm mới hoặc xoá lọc.";
    box.append(div);
    return;
  }

  for(const item of list){
    const card = document.createElement("article");
    card.className = "item-card";
    card.style.setProperty("--c", PILLARS[item.pillar] || "var(--line)");

    if(item.thumb){
      const img = document.createElement("img");
      img.className = "thumb";
      img.src = item.thumb;
      img.alt = "thumbnail";
      card.append(img);
    }

    const title = document.createElement("strong");
    title.className = "title";
    title.textContent =
      item.summary || item.note ||
      (item.text ? item.text.slice(0,90) : (item.url || "Chưa có nội dung"));
    card.append(title);

    if(item.visual_vibe){
      const v = document.createElement("div");
      v.className = "vibe";
      v.innerHTML = `<strong>Trình bày:</strong> `;
      v.append(document.createTextNode(item.visual_vibe));
      card.append(v);
    }

    const badges = document.createElement("div");
    badges.className = "chips";
    if(item.pillar){
      const b = document.createElement("span");
      b.className = "badge";
      b.style.borderColor = PILLARS[item.pillar];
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

    if(item.pillar_reason || item.goal_reason){
      const r = document.createElement("div");
      r.className = "reason";
      r.textContent = [
        item.pillar_reason ? "Pillar: " + item.pillar_reason : "",
        item.goal_reason ? "Mục tiêu: " + item.goal_reason : ""
      ].filter(Boolean).join(" · ");
      card.append(r);
    }

    if(item.note){
      const pnote = document.createElement("div");
      pnote.className = "muted";
      pnote.innerHTML = `<strong>Lưu vì:</strong> `;
      pnote.append(document.createTextNode(item.note));
      card.append(pnote);
    }

    if(item.url && /^https?:\/\//.test(item.url)){
      const a = document.createElement("a");
      a.href = item.url;
      a.target = "_blank";
      a.rel = "noopener";
      a.className = "muted";
      a.textContent = "Mở link gốc ↗";
      card.append(a);
    }

    if(item.notion_url){
      const na = document.createElement("a");
      na.href = item.notion_url;
      na.target = "_blank";
      na.rel = "noopener";
      na.className = "muted";
      na.textContent = "Mở trang Notion ↗";
      card.append(na);
    }

    const quickEdit = document.createElement("div");
    quickEdit.className = "row";
    quickEdit.style.marginTop = "4px";

    const selP = document.createElement("select");
    selP.className = "small";
    selP.add(new Option("Đổi Pillar...", ""));
    PILLAR_KEYS.forEach(pk=> selP.add(new Option(pk, pk)));
    selP.value = item.pillar || "";
    selP.onchange = async ()=>{
      if(!selP.value) return;
      await updateDoc(doc(itemsCol,item.id), { pillar: selP.value, manual_override: true });
    };
    quickEdit.append(selP);

    const selG = document.createElement("select");
    selG.className = "small";
    selG.add(new Option("Đổi Mục tiêu...", ""));
    GOALS.forEach(gk=> selG.add(new Option(gk, gk)));
    selG.value = item.goal || "";
    selG.onchange = async ()=>{
      if(!selG.value) return;
      await updateDoc(doc(itemsCol,item.id), { goal: selG.value, manual_override: true });
    };
    quickEdit.append(selG);
    card.append(quickEdit);

    const actions = document.createElement("div");
    actions.className = "item-actions";

    const briefBtn = document.createElement("button");
    briefBtn.className = "main small";
    briefBtn.textContent = item.quick_brief ? "Xem Brief" : "Tạo Quick Brief";
    briefBtn.onclick = (e)=> createOrOpenBrief(item, false, e.currentTarget);
    actions.append(briefBtn);

    if(item.quick_brief){
      const regenBtn = document.createElement("button");
      regenBtn.className = "ghost small";
      regenBtn.textContent = "Tạo lại Brief";
      regenBtn.onclick = (e)=> createOrOpenBrief(item, true, e.currentTarget);
      actions.append(regenBtn);

      const rawBtn = document.createElement("button");
      rawBtn.className = "ghost small";
      rawBtn.textContent = "Copy nguyên liệu";
      rawBtn.onclick = async ()=>{
        try{
          await navigator.clipboard.writeText(briefToRawInput(item, item.quick_brief));
          $("msg").textContent = "Đã copy nguyên liệu (không tiêu đề).";
          showToast("Đã copy nguyên liệu.");
        }catch(e){
          $("msg").textContent = "Không copy được.";
        }
      };
      actions.append(rawBtn);
    }

    const notionBtn = document.createElement("button");
    notionBtn.className = "ghost small";
    notionBtn.textContent = item.sent_to_notion ? "✓ Đã đưa Notion" : "Đánh dấu đã đưa Notion";
    notionBtn.onclick = async ()=>{
      if(!item.sent_to_notion){
        const notionUrl = prompt("Dán link trang Notion (tuỳ chọn, để trống nếu không có):", item.notion_url || "");
        if(notionUrl === null) return;
        await updateDoc(doc(itemsCol,item.id), {
          sent_to_notion: true,
          notion_url: notionUrl.trim()
        });
        showToast("Đã đánh dấu đã đưa Notion.");
      }else{
        const notionUrl = prompt("Cập nhật link Notion (để trống để bỏ đánh dấu):", item.notion_url || "");
        if(notionUrl === null) return;
        if(!notionUrl.trim()){
          await updateDoc(doc(itemsCol,item.id), { sent_to_notion: false, notion_url: "" });
          showToast("Đã bỏ đánh dấu Notion.");
        }else{
          await updateDoc(doc(itemsCol,item.id), { notion_url: notionUrl.trim() });
          showToast("Đã cập nhật link Notion.");
        }
      }
    };
    actions.append(notionBtn);

    const reBtn = document.createElement("button");
    reBtn.className = "ghost small";
    reBtn.textContent = "Phân tích lại AI";
    reBtn.onclick = (e)=> reclassify(item, e.currentTarget);
    actions.append(reBtn);

    const editBtn = document.createElement("button");
    editBtn.className = "ghost small";
    editBtn.textContent = "Sửa";
    editBtn.onclick = ()=>{
      editingId = item.id;
      $("url").value = item.url || "";
      $("text").value = item.text || "";
      $("note").value = item.note || "";
      $("manualPillar").value = item.pillar || "";
      $("manualGoal").value = item.goal || "";
      $("imgPreview").src = item.thumb || "";
      $("imgPreview").style.display = item.thumb ? "block" : "none";
      $("formTitle").textContent = "Sửa cảm hứng";
      $("cancelEdit").hidden = false;
      window.scrollTo({top:0, behavior:"smooth"});
    };
    actions.append(editBtn);

    const delBtn = document.createElement("button");
    delBtn.className = "danger small";
    delBtn.textContent = "Xoá";
    delBtn.onclick = async ()=>{
      if(!confirm("Xoá cảm hứng này?")) return;
      await deleteDoc(doc(itemsCol,item.id));
    };
    actions.append(delBtn);

    card.append(actions);
    box.append(card);
  }
}

/* =========================================================
   12. CONTENT MIX
   ========================================================= */

function computeMix(){
  const counts = {};
  PILLAR_KEYS.forEach(p=> counts[p] = 0);

  for(const i of allItems){
    if(PILLARS[i.pillar]) counts[i.pillar]++;
  }

  const total = allItems.length;
  const actual = {};
  PILLAR_KEYS.forEach(p=>{
    actual[p] = total ? Math.round((counts[p]/total)*1000)/10 : 0;
  });

  return { counts, actual, total };
}

function renderMix(){
  const { counts, actual, total } = computeMix();
  const rows = $("mixRows");
  if(!rows) return;
  rows.replaceChildren();

  let sum = 0;

  for(const p of PILLAR_KEYS){
    const t = Number(mixTargets[p]) || 0;
    sum += t;
    const a = actual[p] || 0;
    const diff = Math.round((a - t)*10)/10;

    const row = document.createElement("div");
    row.className = "bar-row";

    const label = document.createElement("div");
    label.innerHTML = `<strong>${escapeHtml(p)}</strong><div class="muted">${counts[p]}/${total} bài</div>`;

    const track = document.createElement("div");
    track.className = "bar-track";

    const fill = document.createElement("div");
    fill.className = "bar-actual";
    fill.style.width = Math.min(100, a) + "%";

    const targetMark = document.createElement("div");
    targetMark.className = "bar-target";
    targetMark.style.left = Math.min(100, t) + "%";

    track.append(fill, targetMark);

    const right = document.createElement("div");
    const deltaCls = Math.abs(diff) > 10 ? "delta-warn" : "delta-ok";
    right.innerHTML = `<span class="${deltaCls}">${a}% / ${t}%</span> <span class="muted">(${diff>0?"+":""}${diff})</span>`;

    row.append(label, track, right);
    rows.append(row);
  }

  $("mixSum").textContent = `Tổng mục tiêu: ${Math.round(sum*10)/10}% (nên ~100%)`;
  renderTargetInputs();
}

function renderTargetInputs(){
  let box = $("mixTargetInputs");
  if(!box){
    box = document.createElement("div");
    box.id = "mixTargetInputs";
    box.className = "grid-3";
    box.style.marginTop = "14px";
    $("mixRows").after(box);
  }
  box.replaceChildren();

  for(const p of PILLAR_KEYS){
    const lab = document.createElement("label");
    lab.className = "field";
    lab.textContent = p + " (%)";

    const inp = document.createElement("input");
    inp.type = "number";
    inp.min = 0;
    inp.max = 100;
    inp.step = 1;
    inp.value = mixTargets[p] ?? 0;
    inp.dataset.pillar = p;
    inp.oninput = ()=>{
      mixTargets[p] = Number(inp.value) || 0;
      updateSumOnly();
    };

    lab.append(inp);
    box.append(lab);
  }
}

function updateSumOnly(){
  const sum = PILLAR_KEYS.reduce((s,p)=> s + (Number(mixTargets[p]) || 0), 0);
  $("mixSum").textContent = `Tổng mục tiêu: ${Math.round(sum*10)/10}% (nên ~100%)`;
}

$("saveTargets").onclick = async ()=>{
  $("mixMsg").textContent = "Đang lưu...";
  try{
    document.querySelectorAll("#mixTargetInputs input").forEach(inp=>{
      mixTargets[inp.dataset.pillar] = Number(inp.value) || 0;
    });
    await setDoc(doc(db,"config","mix_target"), {
      targets: mixTargets,
      updated: Date.now()
    });
    $("mixMsg").textContent = "Đã lưu mục tiêu.";
    renderMix();
  }catch(err){
    $("mixMsg").textContent = "Lỗi: " + err.message;
  }
};

$("loadNotionMix").onclick = async ()=>{
  mixTargets = { ...DEFAULT_MIX };
  renderMix();
  document.querySelectorAll("#mixTargetInputs input").forEach(inp=>{
    inp.value = mixTargets[inp.dataset.pillar] ?? 0;
  });
  try{
    await setDoc(doc(db,"config","mix_target"), {
      targets: mixTargets,
      updated: Date.now()
    });
    $("mixMsg").textContent = "Đã nạp và lưu tỷ trọng Notion (tổng 97%).";
  }catch(err){
    $("mixMsg").textContent = "Chưa lưu Firestore được: " + err.message;
  }
};

$("resetEqual").onclick = ()=>{
  const eq = Math.round((100 / PILLAR_KEYS.length) * 10) / 10;
  PILLAR_KEYS.forEach(p=> mixTargets[p] = eq);
  renderMix();
  $("mixMsg").textContent = "Đã chia đều (chưa lưu, bấm Lưu mục tiêu để áp dụng).";
};

/* =========================================================
   13. IDEATION COMPASS
   ========================================================= */

$("runCompass").onclick = async ()=>{
  if(!allItems.length){
    $("compassMsg").textContent = "Kho đang trống, chưa phân tích được.";
    return;
  }

  $("runCompass").disabled = true;
  $("compassMsg").textContent = "AI đang phân tích khoảng trống...";
  showToast("⏳ AI đang phân tích khoảng trống...", false, 0);

  try{
    const { counts, actual, total } = computeMix();
    const seed = $("compassSeed").value.trim();

    const mixSummary = PILLAR_KEYS.map(p =>
      `${p}: thực tế ${actual[p]}% (${counts[p]} bài), mục tiêu ${mixTargets[p] || 0}%`
    ).join("\n");

    const prompt = `Bạn là content strategist cho 2weet World.
${masterContext()}
Gợi ý hướng tìm cảm hứng không được đi ngược Brand Values: không gợi ý nội dung "healthy / free-from / ít đường", không gợi ý kiểu hard-sell hay tạo khan hiếm giả.

Kho cảm hứng hiện có ${total} bài. So sánh tỷ lệ thực tế và mục tiêu từng Pillar:
${mixSummary}
${seed ? `Ưu tiên bối cảnh/dịp sắp tới: ${seed}` : ""}

Hãy chẩn đoán khoảng trống và gợi ý hướng đi tìm cảm hứng cụ thể để lấp đầy. Trả JSON tiếng Việt:
{
  "diagnosis": "1-2 câu nhận xét đang thừa/thiếu pillar nào và hệ quả",
  "actions": [
    {
      "missing_pillar": "Tên pillar đang thiếu",
      "what_to_look_for": "Nên tìm loại bài/ý tưởng gì",
      "visual_format": "Định dạng/visual nên lưu",
      "search_keywords": ["3-5 từ khóa tìm trên Pinterest/IG/TikTok"]
    }
  ],
  "quick_tips": ["2-3 mẹo ngắn để bắt cảm hứng đúng gu 2W"]
}`;

    const raw = await callGemini(prompt, "", true);
    const data = safeJson(raw);
    renderCompass(data);
    $("compassMsg").textContent = "Đã có gợi ý.";
    showToast("✅ Đã có gợi ý hướng tìm cảm hứng.");
  }catch(err){
    $("compassMsg").textContent = "Lỗi: " + err.message;
    showToast("❌ Lỗi Ideation Compass: " + err.message, true, 8000);
  }

  $("runCompass").disabled = false;
};

function renderCompass(data){
  const box = $("compassResult");
  box.replaceChildren();
  if(!data) return;

  if(data.diagnosis){
    const p = document.createElement("p");
    p.innerHTML = `<strong>Chẩn đoán:</strong> `;
    p.append(document.createTextNode(data.diagnosis));
    box.append(p);
  }

  if(Array.isArray(data.actions)){
    for(const act of data.actions){
      const card = document.createElement("div");
      card.className = "vibe";
      card.style.margin = "8px 0";
      card.innerHTML = `
        <strong>Thiếu: ${escapeHtml(act.missing_pillar || "")}</strong><br>
        • Tìm gì: ${escapeHtml(act.what_to_look_for || "")}<br>
        • Visual/format: ${escapeHtml(act.visual_format || "")}<br>
        • Từ khóa: ${(act.search_keywords || []).map(k => `<span class="badge">${escapeHtml(k)}</span>`).join(" ")}
      `;
      box.append(card);
    }
  }

  if(Array.isArray(data.quick_tips) && data.quick_tips.length){
    const ul = document.createElement("ul");
    data.quick_tips.forEach(t=>{
      const li = document.createElement("li");
      li.textContent = t;
      ul.append(li);
    });
    box.append(ul);
  }

  const copyBtn = document.createElement("button");
  copyBtn.className = "main small";
  copyBtn.textContent = "Copy gợi ý";
  copyBtn.onclick = async ()=>{
    const text = [
      data.diagnosis || "",
      "",
      ...(data.actions || []).map(a =>
        `- ${a.missing_pillar}: ${a.what_to_look_for} | ${a.visual_format} | Keywords: ${(a.search_keywords || []).join(", ")}`
      ),
      "",
      ...(data.quick_tips || []).map(t => `• ${t}`)
    ].join("\n");
    try{
      await navigator.clipboard.writeText(text);
      $("compassMsg").textContent = "Đã copy gợi ý.";
    }catch(e){}
  };
  box.append(copyBtn);
}

if("serviceWorker" in navigator){
  navigator.serviceWorker.register("./sw.js").catch(()=>{});
}
