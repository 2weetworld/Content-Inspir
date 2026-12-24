import {initializeApp} from "https://www.gstatic.com/firebasejs/13.5.0/firebase-app.js";
import {initializeAppCheck,ReCaptchaEnterpriseProvider} from "https://www.gstatic.com/firebasejs/13.5.0/firebase-app-check.js";
import {getAuth,GoogleAuthProvider,signInWithPopup,signOut,onAuthStateChanged} from "https://www.gstatic.com/firebasejs/13.5.0/firebase-auth.js";
import {getFirestore,collection,doc,addDoc,updateDoc,deleteDoc,onSnapshot,query,orderBy,setDoc,getDoc} from "https://www.gstatic.com/firebasejs/13.5.0/firebase-firestore.js";
import {getAI,getGenerativeModel,GoogleAIBackend} from "https://www.gstatic.com/firebasejs/13.5.0/firebase-ai.js";
import {firebaseConfig,RECAPTCHA_KEY,MY_EMAIL,MODEL} from "./config.js";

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

// Tỷ trọng lấy đúng bảng Content Pillars trên Notion (tổng 97%)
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

// ---------- TABS ----------
document.querySelectorAll(".tab").forEach(btn=>{
  btn.onclick = ()=>{
    document.querySelectorAll(".tab").forEach(b=>b.classList.remove("active"));
    btn.classList.add("active");
    $("tab-vault").hidden = btn.dataset.tab !== "vault";
    $("tab-mix").hidden = btn.dataset.tab !== "mix";
    $("tab-settings").hidden = btn.dataset.tab !== "settings";
    if(btn.dataset.tab === "mix") renderMix();
  };
});

// ---------- FILL FILTERS ----------
function fillSelect(el, options){
  el.replaceChildren();
  for(const [v,l] of options) el.add(new Option(l,v));
}
fillSelect($("fp"), [["","Tất cả Pillar"], ...PILLAR_KEYS.map(p=>[p,p])]);
fillSelect($("fg"), [["","Tất cả Mục tiêu"], ...GOALS.map(g=>[g,g])]);
$("fp").onchange = $("fg").onchange = $("fn").onchange = render;
$("search").oninput = render;
$("resetFilters").onclick = ()=>{
  $("fp").value=""; $("fg").value=""; $("fn").value=""; $("search").value=""; render();
};

// ---------- AUTH ----------
$("login").onclick = ()=> signInWithPopup(auth,new GoogleAuthProvider());
$("logout").onclick = ()=> signOut(auth);
onAuthStateChanged(auth, user=>{
  const ok = user?.email === MY_EMAIL;
  $("app").hidden = !ok;
  $("login").hidden = ok;
  $("logout").hidden = !ok;
  if(ok){
    onSnapshot(query(itemsCol,orderBy("created","desc")), snap=>{
      allItems = snap.docs.map(d=>({id:d.id,...d.data()}));
      render();
      updateStats();
      renderMix();
    }, err=> $("msg").textContent = "Không tải được: " + err.message);
    loadConfigs();
  }
});

// ---------- CONFIGS ----------
async function loadConfigs(){
  try{
    const master = await getDoc(doc(db,"config","content_master"));
    if(master.exists()) {
      contentMasterText = master.data().text || "";
      $("contentMaster").value = contentMasterText;
    }
    const mix = await getDoc(doc(db,"config","mix_target"));
    if(mix.exists() && mix.data().targets){
      mixTargets = mix.data().targets;
    }else{
      // Mặc định theo tỷ trọng Content Pillars trên Notion (tổng 97%)
      mixTargets = { ...DEFAULT_MIX };
    }
    renderMix();
  }catch(err){ console.warn("loadConfigs", err); }
}

$("saveMaster").onclick = async ()=>{
  $("masterMsg").textContent = "Đang lưu...";
  try{
    contentMasterText = $("contentMaster").value.trim();
    await setDoc(doc(db,"config","content_master"), {text:contentMasterText, updated:Date.now()});
    $("masterMsg").textContent = "Đã lưu Content Master.";
  }catch(err){ $("masterMsg").textContent = "Lỗi: " + err.message; }
};

// ---------- HELPERS ----------
function safeJson(text){
  const s = String(text||"").trim().replace(/^```json\s*/i,"").replace(/^```\s*/i,"").replace(/```$/,"").trim();
  return JSON.parse(s);
}

// Nén ảnh thành thumbnail base64 (~40-80KB)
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
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img,0,0,w,h);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.onerror = reject;
      img.src = reader.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

$("img").onchange = async ()=>{
  const file = $("img").files[0];
  const prev = $("imgPreview");
  if(!file){ prev.style.display="none"; prev.src=""; return; }
  try{
    const dataUrl = await compressImage(file);
    prev.src = dataUrl;
    prev.style.display = "block";
  }catch(e){ prev.style.display="none"; }
};

function masterContext(){
  return contentMasterText
    ? `Content Master của thương hiệu 2weet World:\n${contentMasterText}`
    : `Thương hiệu: 2weet World – tiệm cookies thủ công, phong cách gần gũi, chân thật, chú trọng nguyên liệu và trải nghiệm thưởng thức.`;
}

// ---------- AI CLASSIFY (tự chạy sau khi lưu) ----------
async function classifyItem(data, thumb){
  const model = getGenerativeModel(ai,{model:MODEL,generationConfig:jsonConfig});
  const prompt = `Bạn là content strategist cho 2weet World.
${masterContext()}

Phân tích bài tham khảo người dùng lưu dưới đây (dựa trên caption và ảnh nếu có). Trả về JSON tiếng Việt:
{
  "summary": "Tóm tắt ý chính 1 câu ngắn",
  "pillar": "Chọn 1 trong: ${PILLAR_KEYS.join(" | ")}",
  "pillar_reason": "1 câu ngắn vì sao xếp vào pillar này",
  "goal": "Chọn 1 trong: ${GOALS.join(" | ")}",
  "goal_reason": "1 câu ngắn vì sao thuộc mục tiêu này",
  "format": "Ảnh đơn | Carousel | Video ngắn / Reel / TikTok | Story | Chữ / Blog / Thread | Khác",
  "visual_vibe": "Mô tả ngắn phong cách trình bày/thị giác: màu sắc, bố cục, ánh sáng, đạo cụ, kiểu ảnh (1-2 câu) để người dùng dễ hình dung"
}

Caption / nội dung:
${data.text || "(Không có caption, chỉ có ảnh/link)"}

Ghi chú:
${data.note || "(Không có)"}

Link:
${data.url || "(Không có)"}`;

  const parts = [prompt];
  if(thumb){
    const base64 = thumb.split(",")[1];
    parts.push({ inlineData:{ data:base64, mimeType:"image/jpeg" } });
  }
  const res = await model.generateContent(parts);
  const parsed = safeJson(res.response.text());
  if(!PILLARS[parsed.pillar]) parsed.pillar = "";
  if(!GOALS.includes(parsed.goal)) parsed.goal = "";
  return parsed;
}

// ---------- SUBMIT ----------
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
      try{
        const aiData = await classifyItem({url,text,note}, thumb);
        const update = { ...aiData };
        // Tôn trọng lựa chọn tay nếu có
        if(manualPillar) update.pillar = manualPillar;
        if(manualGoal) update.goal = manualGoal;
        await updateDoc(ref, update);
        $("msg").textContent = "Đã lưu và phân loại xong.";
      }catch(err){
        $("msg").textContent = "Đã lưu nhưng AI chưa phân loại được: " + err.message;
      }
    }else{
      $("msg").textContent = "Đã lưu. Thêm caption/ảnh rồi bấm 'Phân tích lại AI' nếu muốn.";
    }
  }catch(err){
    $("msg").textContent = "Chưa lưu được: " + err.message;
  }
  $("save").disabled = false;
};

$("cancelEdit").onclick = ()=>{
  editingId = null;
  $("form").reset();
  $("imgPreview").style.display = "none";
  $("formTitle").textContent = "Thêm cảm hứng";
  $("cancelEdit").hidden = true;
  $("msg").textContent = "";
};

// ---------- RE-CLASSIFY ----------
async function reclassify(item){
  $("msg").textContent = "AI đang phân tích lại...";
  try{
    const aiData = await classifyItem({url:item.url||"", text:item.text||"", note:item.note||""}, item.thumb||"");
    await updateDoc(doc(itemsCol,item.id), aiData);
    $("msg").textContent = "Đã phân tích lại.";
  }catch(err){
    $("msg").textContent = "Không phân tích lại được: " + err.message;
  }
}

// ---------- QUICK BRIEF ----------
async function generateQuickBrief(item){
  const model = getGenerativeModel(ai,{model:MODEL,generationConfig:jsonConfig});
  const prompt = `Bạn là content strategist cho 2weet World.
${masterContext()}
Lưu ý bắt buộc khi viết Quick Brief:
- Hooks và CTA phải đúng giọng 2W: ấm áp, thật thà, CTA mềm; không giục mua, không xưng "em", không dùng từ teen ("gạu gọ", "chời ơi"...).
- Không tả bánh hời hợt kiểu "rất ngon, ngọt thanh, béo ngậy"; hãy gợi texture, âm thanh khi cắn, ánh sáng tự nhiên.
- Không dùng claim "healthy / ít đường / free-from".
Từ cảm hứng đã lưu dưới đây, tạo một "Quick Brief" ngắn gọn để người dùng dán sang Notion làm tiếp. Không viết kịch bản quá dài.
Trả về JSON tiếng Việt:
{
  "insight": "Vì sao bài này hiệu quả / tâm lý khán giả (1-2 câu)",
  "angle_2w": "Góc kể phù hợp cho 2W (1 câu)",
  "visual_cue": "Cách trình bày dễ hình dung: bố cục, tông màu, đạo cụ, ánh sáng, kiểu overlay (2-3 câu)",
  "hooks": ["3 câu hook ngắn khác kiểu: tò mò / nỗi đau / kể chuyện"],
  "cta": "CTA gợi ý phù hợp",
  "checklist": ["4-6 gạch đầu dòng tư liệu/hành động cần chuẩn bị để quay/chụp/viết"]
}

Cảm hứng:
- Tóm tắt: ${item.summary || ""}
- Pillar: ${item.pillar || ""}
- Visual vibe: ${item.visual_vibe || ""}
- Caption gốc: ${(item.text || "").slice(0,900)}
- Ghi chú: ${item.note || ""}`;

  const parts = [prompt];
  if(item.thumb){
    parts.push({ inlineData:{ data:item.thumb.split(",")[1], mimeType:"image/jpeg" } });
  }
  const res = await model.generateContent(parts);
  const parsed = safeJson(res.response.text());
  if(!Array.isArray(parsed.hooks)) parsed.hooks = [];
  if(!Array.isArray(parsed.checklist)) parsed.checklist = [];
  return parsed;
}

function briefToMarkdown(item, b){
  const lines = [];
  lines.push(`# Quick Brief – ${item.summary || "Cảm hứng 2W"}`);
  lines.push(`**Pillar:** ${item.pillar || "—"}  |  **Mục tiêu:** ${item.goal || "—"}`);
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
  (b.hooks||[]).forEach((h,i)=> lines.push(`${i+1}. ${h}`));
  lines.push("");
  lines.push(`## CTA`);
  lines.push(b.cta || "—");
  lines.push("");
  lines.push(`## Checklist tư liệu cần chuẩn bị`);
  (b.checklist||[]).forEach(c=> lines.push(`- [ ] ${c}`));
  lines.push("");
  if(item.url) lines.push(`**Link gốc:** ${item.url}`);
  return lines.join("\n");
}

function openBriefModal(item, brief){
  currentBriefItem = item;
  $("briefTitle").textContent = "Quick Brief – " + (item.summary || "Cảm hứng");
  const body = $("briefBody");
  body.replaceChildren();

  const sections = [
    ["Insight", brief.insight],
    ["Góc kể cho 2W", brief.angle_2w],
    ["Cách trình bày (Visual Cue)", brief.visual_cue],
  ];
  for(const [title, val] of sections){
    const div = document.createElement("div");
    div.className = "brief-section";
    div.innerHTML = `<h4>${title}</h4><div>${escapeHtml(val || "—")}</div>`;
    body.append(div);
  }

  const hooksDiv = document.createElement("div");
  hooksDiv.className = "brief-section";
  hooksDiv.innerHTML = `<h4>3 Hook gợi ý</h4><ul>${(brief.hooks||[]).map(h=>`<li>${escapeHtml(h)}</li>`).join("")}</ul>`;
  body.append(hooksDiv);

  const ctaDiv = document.createElement("div");
  ctaDiv.className = "brief-section";
  ctaDiv.innerHTML = `<h4>CTA</h4><div>${escapeHtml(brief.cta || "—")}</div>`;
  body.append(ctaDiv);

  const checkDiv = document.createElement("div");
  checkDiv.className = "brief-section";
  checkDiv.innerHTML = `<h4>Checklist tư liệu</h4><ul>${(brief.checklist||[]).map(c=>`<li>☐ ${escapeHtml(c)}</li>`).join("")}</ul>`;
  body.append(checkDiv);

  $("briefCopyMsg").textContent = "";
  $("briefDlg").showModal();
}

function escapeHtml(s){
  return String(s||"").replace(/[&<>"']/g, m=>({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[m]));
}

$("briefClose").onclick = ()=> $("briefDlg").close();
$("copyBriefMd").onclick = async ()=>{
  if(!currentBriefItem || !currentBriefItem.quick_brief) return;
  const md = briefToMarkdown(currentBriefItem, currentBriefItem.quick_brief);
  try{
    await navigator.clipboard.writeText(md);
    $("briefCopyMsg").textContent = "Đã copy Markdown, dán vào Notion được.";
  }catch(e){
    $("briefCopyMsg").textContent = "Không copy tự động được.";
  }
};

async function createOrOpenBrief(item){
  if(item.quick_brief){
    openBriefModal(item, item.quick_brief);
    return;
  }
  $("msg").textContent = "AI đang tạo Quick Brief...";
  try{
    const brief = await generateQuickBrief(item);
    await updateDoc(doc(itemsCol,item.id), { quick_brief: brief });
    // cập nhật local ngay
    item.quick_brief = brief;
    openBriefModal(item, brief);
    $("msg").textContent = "Đã tạo Quick Brief.";
  }catch(err){
    $("msg").textContent = "Không tạo được Quick Brief: " + err.message;
  }
}

// ---------- RENDER VAULT ----------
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

  let list = allItems.filter(item=>{
    if(p && item.pillar !== p) return false;
    if(g && item.goal !== g) return false;
    if(n === "yes" && !item.sent_to_notion) return false;
    if(n === "no" && item.sent_to_notion) return false;
    if(kw){
      const hay = [item.summary,item.visual_vibe,item.note,item.text,item.pillar,item.goal,item.url,item.pillar_reason,item.goal_reason].join(" ").toLowerCase();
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
    title.textContent = item.summary || item.note || (item.text ? item.text.slice(0,90) : (item.url || "Chưa có nội dung"));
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
    if(item.pillar){ const b=document.createElement("span"); b.className="badge"; b.style.borderColor=PILLARS[item.pillar]; b.textContent=item.pillar; badges.append(b); }
    if(item.goal){ const b=document.createElement("span"); b.className="badge"; b.textContent=item.goal; badges.append(b); }
    if(item.format){ const b=document.createElement("span"); b.className="badge"; b.textContent=item.format; badges.append(b); }
    card.append(badges);

    if(item.pillar_reason || item.goal_reason){
      const r = document.createElement("div");
      r.className = "reason";
      r.textContent = [item.pillar_reason ? "Pillar: "+item.pillar_reason : "", item.goal_reason ? "Mục tiêu: "+item.goal_reason : ""].filter(Boolean).join(" · ");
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
      a.href = item.url; a.target = "_blank"; a.rel = "noopener";
      a.className = "muted";
      a.textContent = "Mở link gốc ↗";
      card.append(a);
    }

    // Inline đổi pillar / goal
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
    briefBtn.onclick = ()=> createOrOpenBrief(item);
    actions.append(briefBtn);

    if(item.quick_brief){
      const copyBtn = document.createElement("button");
      copyBtn.className = "ghost small";
      copyBtn.textContent = "Copy Brief";
      copyBtn.onclick = async ()=>{
        try{
          await navigator.clipboard.writeText(briefToMarkdown(item, item.quick_brief));
          $("msg").textContent = "Đã copy Quick Brief dạng Markdown.";
        }catch(e){ $("msg").textContent = "Không copy được."; }
      };
      actions.append(copyBtn);
    }

    const notionBtn = document.createElement("button");
    notionBtn.className = "ghost small";
    notionBtn.textContent = item.sent_to_notion ? "✓ Đã đưa Notion" : "Đánh dấu đã đưa Notion";
    notionBtn.onclick = ()=> updateDoc(doc(itemsCol,item.id), { sent_to_notion: !item.sent_to_notion });
    actions.append(notionBtn);

    const reBtn = document.createElement("button");
    reBtn.className = "ghost small";
    reBtn.textContent = "Phân tích lại AI";
    reBtn.onclick = ()=> reclassify(item);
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

// ---------- CONTENT MIX ----------
function computeMix(){
  const counts = {};
  PILLAR_KEYS.forEach(p=> counts[p]=0);
  for(const i of allItems){ if(PILLARS[i.pillar]) counts[i.pillar]++; }
  const total = allItems.length;
  const actual = {};
  PILLAR_KEYS.forEach(p=> actual[p] = total ? Math.round((counts[p]/total)*1000)/10 : 0);
  return {counts, actual, total};
}

function renderMix(){
  const {counts, actual, total} = computeMix();
  const rows = $("mixRows");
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
    label.innerHTML = `<strong>${p}</strong><div class="muted">${counts[p]}/${total} bài</div>`;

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
  // render inputs into a small form area if not present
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
    inp.min = 0; inp.max = 100; inp.step = 1;
    inp.value = mixTargets[p] ?? 0;
    inp.dataset.pillar = p;
    inp.oninput = ()=>{ mixTargets[p] = Number(inp.value)||0; updateSumOnly(); };
    lab.append(inp);
    box.append(lab);
  }
}
function updateSumOnly(){
  const sum = PILLAR_KEYS.reduce((s,p)=> s + (Number(mixTargets[p])||0), 0);
  $("mixSum").textContent = `Tổng mục tiêu: ${Math.round(sum*10)/10}% (nên ~100%)`;
}

$("saveTargets").onclick = async ()=>{
  $("mixMsg").textContent = "Đang lưu...";
  try{
    // đọc lại từ inputs
    document.querySelectorAll("#mixTargetInputs input").forEach(inp=>{
      mixTargets[inp.dataset.pillar] = Number(inp.value)||0;
    });
    await setDoc(doc(db,"config","mix_target"), {targets: mixTargets, updated: Date.now()});
    $("mixMsg").textContent = "Đã lưu mục tiêu.";
    renderMix();
  }catch(err){ $("mixMsg").textContent = "Lỗi: " + err.message; }
};
$("loadNotionMix").onclick = async ()=>{
  mixTargets = { ...DEFAULT_MIX };
  renderMix();
  document.querySelectorAll("#mixTargetInputs input").forEach(inp=>{
    inp.value = mixTargets[inp.dataset.pillar] ?? 0;
  });
  try{
    await setDoc(doc(db,"config","mix_target"), {targets: mixTargets, updated: Date.now()});
    $("mixMsg").textContent = "Đã nạp và lưu tỷ trọng Notion (tổng 97%). Bạn có thể cộng thêm 3% vào 1 pillar nếu muốn đủ 100%.";
  }catch(err){
    $("mixMsg").textContent = "Đã nạp 97% vào form, chưa lưu Firestore được: " + err.message;
  }
};
$("resetEqual").onclick = ()=>{
  const eq = Math.round((100/PILLAR_KEYS.length)*10)/10;
  PILLAR_KEYS.forEach(p=> mixTargets[p]=eq);
  renderMix();
  $("mixMsg").textContent = "Đã chia đều (chưa lưu, bấm Lưu mục tiêu để áp dụng).";
};

// ---------- IDEATION COMPASS ----------
$("runCompass").onclick = async ()=>{
  if(!allItems.length){
    $("compassMsg").textContent = "Kho đang trống, chưa phân tích được.";
    return;
  }
  $("runCompass").disabled = true;
  $("compassMsg").textContent = "AI đang phân tích khoảng trống...";
  try{
    const {counts, actual, total} = computeMix();
    const seed = $("compassSeed").value.trim();
    const model = getGenerativeModel(ai,{model:MODEL,generationConfig:jsonConfig});
    const mixSummary = PILLAR_KEYS.map(p=>`${p}: thực tế ${actual[p]}% (${counts[p]} bài), mục tiêu ${mixTargets[p]||0}%`).join("\n");

    const prompt = `Bạn là content strategist cho 2weet World.
${masterContext()}
Gợi ý hướng tìm cảm hứng không được đi ngược Brand Values: không gợi ý nội dung "healthy / free-from / ít đường", không gợi ý kiểu hard-sell hay tạo khan hiếm giả.
Lưu ý bắt buộc: Không dùng các từ "healthy", "ít đường", "guilt-free", "free-from" trong summary/vibe/apply vì 2W đã bỏ các claim này từ 13/12. Nếu bài gốc có nhắc tới, ghi chú rõ đó là claim không áp dụng cho 2W.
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
      "visual_format": "Định dạng/visual nên lưu (vd: carousel hậu trường, reel quay cận nguyên liệu...)",
      "search_keywords": ["3-5 từ khóa tìm trên Pinterest/IG/TikTok"]
    }
  ],
  "quick_tips": ["2-3 mẹo ngắn để bắt cảm hứng đúng gu 2W"]
}`;

    const res = await model.generateContent(prompt);
    const data = safeJson(res.response.text());
    renderCompass(data);
    $("compassMsg").textContent = "Đã có gợi ý.";
  }catch(err){
    $("compassMsg").textContent = "Lỗi: " + err.message;
  }
  $("runCompass").disabled = false;
};

function renderCompass(data){
  const box = $("compassResult");
  box.replaceChildren();
  if(!data){ return; }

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
        <strong>Thiếu: ${escapeHtml(act.missing_pillar||"")}</strong><br>
        • Tìm gì: ${escapeHtml(act.what_to_look_for||"")}<br>
        • Visual/format: ${escapeHtml(act.visual_format||"")}<br>
        • Từ khóa: ${(act.search_keywords||[]).map(k=>`<span class="badge">${escapeHtml(k)}</span>`).join(" ")}
      `;
      box.append(card);
    }
  }

  if(Array.isArray(data.quick_tips) && data.quick_tips.length){
    const ul = document.createElement("ul");
    data.quick_tips.forEach(t=>{ const li=document.createElement("li"); li.textContent=t; ul.append(li); });
    box.append(ul);
  }

  const copyBtn = document.createElement("button");
  copyBtn.className = "main small";
  copyBtn.textContent = "Copy gợi ý";
  copyBtn.onclick = async ()=>{
    const text = [
      data.diagnosis || "",
      "",
      ...(data.actions||[]).map(a=>`- ${a.missing_pillar}: ${a.what_to_look_for} | ${a.visual_format} | Keywords: ${(a.search_keywords||[]).join(", ")}`),
      "",
      ...(data.quick_tips||[]).map(t=>`• ${t}`)
    ].join("\n");
    try{ await navigator.clipboard.writeText(text); $("compassMsg").textContent="Đã copy gợi ý."; }catch(e){}
  };
  box.append(copyBtn);
}

if("serviceWorker" in navigator){
  navigator.serviceWorker.register("./sw.js").catch(()=>{});
}
