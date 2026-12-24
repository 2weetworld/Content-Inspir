import {initializeApp} from "https://www.gstatic.com/firebasejs/13.5.0/firebase-app.js";
import {initializeAppCheck,ReCaptchaEnterpriseProvider} from "https://www.gstatic.com/firebasejs/13.5.0/firebase-app-check.js";
import {getAuth,GoogleAuthProvider,signInWithPopup,onAuthStateChanged} from "https://www.gstatic.com/firebasejs/13.5.0/firebase-auth.js";
import {getFirestore,collection,doc,addDoc,updateDoc,deleteDoc,onSnapshot,query,orderBy} from "https://www.gstatic.com/firebasejs/13.5.0/firebase-firestore.js";
import {getAI,getGenerativeModel,GoogleAIBackend} from "https://www.gstatic.com/firebasejs/13.5.0/firebase-ai.js";
import {firebaseConfig,RECAPTCHA_KEY,MY_EMAIL,MODEL} from "./config.js";

const PILLARS={"Product & Sensory":"#5b9a68","BTS / Craft / R&D":"#96684a","Brand World & POV":"#d9a81e","Lifestyle / Ritual / Aesthetic":"#d9688f","Community / Social Proof / UGC":"#8a66b5","Education / Guide / Objection Handling":"#4a85bd","Promotion / Loyalty / Customer Care":"#cb5148"};
const STATUS=["Mới lưu","Sẽ làm","Đã làm"];
const app=initializeApp(firebaseConfig);
initializeAppCheck(app,{provider:new ReCaptchaEnterpriseProvider(RECAPTCHA_KEY),isTokenAutoRefreshEnabled:true});
const auth=getAuth(app), items=collection(getFirestore(app),"items");
const model=getGenerativeModel(getAI(app,{backend:new GoogleAIBackend()}),{model:MODEL,generationConfig:{responseMimeType:"application/json"}});
const $=id=>document.getElementById(id);
let all=[], editing=null;

// Nhận bài được chia sẻ từ Android: link thường nằm trong "text"
const q=new URLSearchParams(location.search);
const shared=[q.get("url"),q.get("text"),q.get("title")].filter(Boolean).join("\n");
const link=shared.match(/https?:\/\/\S+/)?.[0]||"";
$("url").value=link; $("text").value=shared.replace(link,"").trim();

const fill=(el,list)=>list.forEach(([v,t])=>el.add(new Option(t,v)));
fill($("fp"),[["","Mọi pillar"],...Object.keys(PILLARS).map(p=>[p,p])]);
fill($("fs"),[["","Mọi trạng thái"],["review","Xem lại hôm nay (3 bài cũ nhất)"],...STATUS.map(s=>[s,s])]);
$("fp").onchange=$("fs").onchange=render;
$("login").onclick=()=>signInWithPopup(auth,new GoogleAuthProvider());
onAuthStateChanged(auth,u=>{
  const ok=u?.email===MY_EMAIL;
  $("app").hidden=!ok; $("login").hidden=ok;
  if(ok) onSnapshot(query(items,orderBy("created","desc")),s=>{all=s.docs.map(d=>({id:d.id,...d.data()}));render()},e=>$("msg").textContent="Không tải được: "+e.message);
});

async function classify(d,file){
  const parts=[`Bạn hỗ trợ tiệm cookies 2weet World. Phân tích bài tham khảo dưới đây, chỉ dựa trên nội dung và ảnh được đưa, không đoán từ link. Trả JSON tiếng Việt: {"summary":"ý chính 1 câu","goal":"Reach|Interest|Trust|Purchase|Retention|Advocacy","pillar":"một trong: ${Object.keys(PILLARS).join("; ")}","format":"Chữ|Ảnh đơn|Carousel|Video ngắn|Vlog","apply":"cách 2W áp dụng, không sao chép"}\nNội dung: ${d.text}\nGhi chú: ${d.note}`];
  if(file){
    const data=await new Promise(r=>{const f=new FileReader();f.onload=()=>r(f.result.split(",")[1]);f.readAsDataURL(file)});
    parts.push({inlineData:{data,mimeType:file.type}});
  }
  return JSON.parse((await model.generateContent(parts)).response.text());
}

$("form").onsubmit=async e=>{
  e.preventDefault();
  const d={url:$("url").value.trim(),text:$("text").value.trim(),note:$("note").value.trim()}, file=$("img").files[0];
  if(!d.url&&!d.text&&!file){$("msg").textContent="Dán link, nội dung hoặc chọn ảnh trước.";return}
  $("save").disabled=true; $("msg").textContent="Đang lưu...";
  try{
    let ref;
    if(editing){ref=doc(items,editing);await updateDoc(ref,d)}
    else ref=await addDoc(items,{...d,status:STATUS[0],created:Date.now()});
    editing=null; e.target.reset(); history.replaceState(null,"","/");
    if(d.text||file){
      $("msg").textContent="Đã lưu, AI đang phân loại...";
      try{
        const a=await classify(d,file);
        if(!PILLARS[a.pillar]) a.pillar="";
        await updateDoc(ref,a); $("msg").textContent="Đã lưu và phân loại.";
      }catch(err){$("msg").textContent="Đã lưu, chưa phân loại được: "+err.message}
    }else $("msg").textContent="Đã lưu. Bấm Sửa để thêm caption hoặc ảnh cho AI.";
  }catch(err){$("msg").textContent="Chưa lưu được: "+err.message}
  $("save").disabled=false;
};

function el(tag,text,parent){const n=document.createElement(tag);n.textContent=text;parent.append(n);return n}
function render(){
  const p=$("fp").value,s=$("fs").value;
  let list=all.filter(i=>(!p||i.pillar===p)&&(!s||i.status===(s==="review"?STATUS[0]:s)));
  if(s==="review") list=list.slice(-3);
  $("list").replaceChildren();
  if(!list.length) el("p","Chưa có bài nào ở mục này. Chia sẻ một bài vào đây nhé.",$("list"));
  for(const i of list){
    const c=el("article","",$("list")); c.style.setProperty("--c",PILLARS[i.pillar]||"var(--line)");
    el("strong",i.summary||i.note||i.text.slice(0,90)||"Chưa phân loại",c);
    if(i.pillar) el("p",`${i.pillar}. Mục tiêu: ${i.goal}. ${i.format}.`,c);
    if(i.apply) el("p","Áp dụng: "+i.apply,c);
    if(i.note) el("p","Lưu vì: "+i.note,c);
    if(/^https?:\/\//.test(i.url)){const a=el("a","Mở bài gốc",el("p","",c));a.href=i.url;a.target="_blank";a.rel="noopener"}
    const row=el("div","",c), sel=el("select","",row);
    fill(sel,STATUS.map(x=>[x,x])); sel.value=i.status;
    sel.onchange=()=>updateDoc(doc(items,i.id),{status:sel.value});
    el("button","Sao chép",row).onclick=async()=>{
      await navigator.clipboard.writeText(`${i.summary||i.note}\nPillar: ${i.pillar||""}\nGoal: ${i.goal||""}\nÁp dụng: ${i.apply||""}\nNguồn: ${i.url}`);
      $("msg").textContent="Đã sao chép, dán vào Idea Bank.";
    };
    el("button","Sửa",row).onclick=()=>{editing=i.id;for(const k of ["url","text","note"])$(k).value=i[k];scrollTo(0,0)};
    el("button","Xoá",row).onclick=()=>confirm("Xoá bài này?")&&deleteDoc(doc(items,i.id));
  }
}
if("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js");
