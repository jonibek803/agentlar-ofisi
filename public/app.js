const loginScreen=document.getElementById("login-screen"),loginForm=document.getElementById("login-form"),loginPassword=document.getElementById("login-password"),loginError=document.getElementById("login-error"),loginButton=document.getElementById("login-button"),appRoot=document.getElementById("app"),logoutButton=document.getElementById("logout");
const form=document.getElementById("chat"),input=document.getElementById("message"),messages=document.getElementById("messages"),statusText=document.getElementById("status"),sendButton=document.getElementById("send-button"),fileInput=document.getElementById("file-input"),attachButton=document.getElementById("attach-button"),preview=document.getElementById("attachment-preview");let selectedFiles=[];const MAX_FILE=20*1024*1024,MAX_FILES=4;
async function bootSession(){try{const r=await fetch("/api/session",{cache:"no-store"}),s=await r.json();if(!s.loginConfigured){loginError.textContent="Serverda administrator paroli sozlanmagan.";return}if(s.authenticated){loginScreen.hidden=true;appRoot.hidden=false;checkStatus()}}catch{loginError.textContent="Server bilan aloqa yo‘q. Keyinroq urinib ko‘ring."}}
loginForm.addEventListener("submit",async e=>{e.preventDefault();loginButton.disabled=true;loginButton.textContent="Tekshirilmoqda…";loginError.textContent="";try{const r=await fetch("/api/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({password:loginPassword.value})}),d=await r.json();if(!r.ok)throw Error(d.error||"Kirish amalga oshmadi.");loginPassword.value="";await bootSession()}catch(err){loginError.textContent=err.message}finally{loginButton.disabled=false;loginButton.textContent="Kirish"}});
logoutButton.addEventListener("click",async()=>{await fetch("/api/logout",{method:"POST"});appRoot.hidden=true;loginScreen.hidden=false;loginPassword.focus()});
function addTextMessage(text,type){const el=document.createElement("div");el.className="message "+type;if(type==="bot"){const s=document.createElement("div");s.className="sender";s.textContent="AGENTLAR OFISI";el.appendChild(s)}const body=document.createElement("div");body.textContent=text;el.appendChild(body);messages.appendChild(el);el.scrollIntoView({behavior:"smooth",block:"end"});return el}
let chatPollenToken=sessionStorage.getItem("pollen_access_token")||"";
function chatB64url(bytes){return btoa(String.fromCharCode(...new Uint8Array(bytes))).split("+").join("-").split("/").join("_").replace(/=+$/,"")}
async function readGeneratedVideo(response){
  const type=(response.headers.get("content-type")||"").toLowerCase();
  if(!response.ok){let msg="HTTP "+response.status;try{const er=await response.clone().json();msg=er.error?.message||er.error_description||er.message||er.error||msg}catch{}throw Error(msg)}
  if(type.includes("application/json")){
    const data=await response.json();
    if(data.id||data.job_id)return {jobId:data.id||data.job_id};
    const item=data.data?.[0]||data;
    if(item.url)return {url:item.url};
    if(item.b64_json){const raw=atob(item.b64_json),bytes=new Uint8Array(raw.length);for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);return {blob:new Blob([bytes],{type:"video/mp4"})}}
    throw Error(data.error?.message||data.message||"Video xizmati MP4 fayl o‘rniga tushunarsiz javob qaytardi.");
  }
  if(type.includes("video/")||type.includes("application/octet-stream")){
    const blob=await response.blob();if(blob.size<10000)throw Error("Video fayli juda kichik yoki to‘liq kelmadi.");return {blob};
  }
  const sample=(await response.clone().text()).slice(0,300);
  throw Error("Video fayli kelmadi ("+(type||"noma’lum format")+"). "+sample);
}
async function pollChatVideoJob(jobId,token,notice){
  for(let i=0;i<120;i++){
    await new Promise(r=>setTimeout(r,5000));
    const r=await fetch("https://gen.pollinations.ai/v1/jobs/"+encodeURIComponent(jobId),{headers:{Authorization:"Bearer "+token}});
    if(!r.ok){let msg="HTTP "+r.status;try{const d=await r.json();msg=d.error?.message||d.message||msg}catch{}throw Error("Video holatini tekshirishda xatolik: "+msg)}
    const d=await r.json();
    if(d.status==="failed")throw Error(d.error?.message||d.error||"Video yaratish muvaffaqiyatsiz tugadi.");
    if(d.status==="succeeded"||d.status==="completed"){
      const rr=await fetch("https://gen.pollinations.ai/v1/jobs/"+encodeURIComponent(jobId)+"/result",{headers:{Authorization:"Bearer "+token}});
      return await readGeneratedVideo(rr);
    }
    if(notice)notice.textContent="Video yaratilmoqda… "+(i+1)*5+" soniya";
  }
  throw Error("Video 10 daqiqada tayyor bo‘lmadi. Keyinroq qayta urinib ko‘ring.");
}
function showChatVideo(result,notice){
  let url=result.url||"";
  if(result.blob)url=URL.createObjectURL(result.blob);
  if(!url)throw Error("Video havolasi olinmadi.");
  const mime=result.mimeType||result.blob?.type||"video/mp4";
  const ext=mime.includes("webm")?"webm":"mp4";
  const wrap=document.createElement("div");wrap.className="message bot";
  const sender=document.createElement("div");sender.className="sender";sender.textContent=result.fallback?"MOTION VIDEO — TAYYOR":"AI VIDEO — TAYYOR";
  const video=document.createElement("video");video.src=url;video.controls=true;video.playsInline=true;video.preload="metadata";video.style.width="100%";video.style.borderRadius="12px";
  video.onerror=()=>{const err=document.createElement("div");err.textContent="Video havolasi ochilmadi. Quyidagi havola orqali alohida ochib ko‘ring.";wrap.append(err)};
  const link=document.createElement("a");link.href=url;link.target="_blank";link.rel="noopener noreferrer";link.download="agentlar-ofisi-video."+ext;link.textContent="Videoni ochish / saqlash";link.style.display="block";link.style.marginTop="10px";link.style.color="var(--accent,#8ab4ff)";
  wrap.append(sender,video,link);
  if(result.fallback){const note=document.createElement("div");note.textContent="Bepul zaxira rejimi: so‘rovingiz asosida animatsion motion-design rolik yaratildi.";note.style.marginTop="8px";note.style.opacity=".8";wrap.append(note)}
  if(notice)notice.replaceWith(wrap);else messages.appendChild(wrap);wrap.scrollIntoView({behavior:"smooth",block:"end"});
}
function motionLines(ctx,text,maxWidth,maxLines=4){
  const words=String(text||"").replace(/https?:\\/\\/\\S+/g,"").trim().split(/\\s+/),lines=[];let line="";
  for(const word of words){const test=line?line+" "+word:word;if(ctx.measureText(test).width>maxWidth&&line){lines.push(line);line=word}else line=test}
  if(line)lines.push(line);
  if(lines.length>maxLines){lines.length=maxLines;lines[maxLines-1]=lines[maxLines-1].replace(/[.,;:!?]?$/,"")+"…"}
  return lines;
}
function roundedRect(ctx,x,y,w,h,r){
  const q=Math.min(r,w/2,h/2);ctx.beginPath();ctx.moveTo(x+q,y);ctx.arcTo(x+w,y,x+w,y+h,q);ctx.arcTo(x+w,y+h,x,y+h,q);ctx.arcTo(x,y+h,x,y,q);ctx.arcTo(x,y,x+w,y,q);ctx.closePath();
}
function drawGlow(ctx,x,y,r,color,alpha=1){
  const hex=color.replace("#","").slice(0,6),n=parseInt(hex,16),rr=(n>>16)&255,gg=(n>>8)&255,bb=n&255;
  const g=ctx.createRadialGradient(x,y,0,x,y,r);g.addColorStop(0,"rgba("+rr+","+gg+","+bb+","+(.24*alpha)+")");g.addColorStop(1,"rgba("+rr+","+gg+","+bb+",0)");ctx.fillStyle=g;ctx.fillRect(x-r,y-r,r*2,r*2);
}
async function generateFreeMotionVideo(prompt,notice){
  if(!window.MediaRecorder||!HTMLCanvasElement.prototype.captureStream)throw Error("Bu brauzer video eksportini qo‘llamaydi. Safari yoki Chrome’ni yangilang.");
  const canvas=document.createElement("canvas");canvas.width=1080;canvas.height=1920;
  const ctx=canvas.getContext("2d",{alpha:false});if(!ctx)throw Error("Video chizish muhiti ochilmadi.");
  const stream=canvas.captureStream(30),types=["video/mp4;codecs=h264","video/mp4","video/webm;codecs=vp9","video/webm;codecs=vp8","video/webm"];
  const mimeType=types.find(t=>MediaRecorder.isTypeSupported?.(t))||"";
  let recorder;try{recorder=mimeType?new MediaRecorder(stream,{mimeType,videoBitsPerSecond:8000000}):new MediaRecorder(stream,{videoBitsPerSecond:8000000})}catch{stream.getTracks().forEach(t=>t.stop());throw Error("Bu brauzer video formatini eksport qila olmaydi.")}
  const chunks=[],duration=11.5,start=performance.now(),raw=String(prompt||"Yangi g‘oya").replace(/https?:\\/\\/\\S+/g,"").trim();
  const headline=raw.replace(/(9:?16|16:?9|1080p|4k|formatda|video yarat|rolik yarat|motion.?design)/ig,"").trim().slice(0,125)||"Yangi g‘oya";
  const colors=[["#071426","#123d57","#31d5df"],["#100d2b","#32205c","#a78bfa"],["#071c2b","#0b5260","#6df0d0"]];
  const lines=(()=>{ctx.font="900 92px Arial";return motionLines(ctx,headline,850,4)})();
  const particles=Array.from({length:65},(_,i)=>({x:(i*197%1080),y:(i*331%1920),r:2+(i%5),phase:i*.7,speed:12+i%26}));
  ctx.textAlign="center";ctx.textBaseline="middle";
  function frame(now){
    const t=Math.min(duration,(now-start)/1000),p=t/duration,w=canvas.width,h=canvas.height;
    const scene=t<2.8?0:t<5.8?1:t<8.8?2:3,local=scene===0?t/2.8:scene===1?(t-2.8)/3:scene===2?(t-5.8)/3:(t-8.8)/2.7;
    const pal=colors[Math.min(scene,2)],bg=ctx.createLinearGradient(0,0,w,h);bg.addColorStop(0,pal[0]);bg.addColorStop(.58,pal[1]);bg.addColorStop(1,"#050b18");ctx.fillStyle=bg;ctx.fillRect(0,0,w,h);
    drawGlow(ctx,scene%2?820:250,430,650,pal[2]+"ALPHA",1);
    drawGlow(ctx,scene%2?170:890,1440,620,"#4779ffALPHA",.8);
    ctx.save();ctx.translate(540,960);ctx.rotate(-.16);ctx.strokeStyle="rgba(180,220,255,.075)";ctx.lineWidth=2;
    for(let x=-900;x<=900;x+=90){ctx.beginPath();ctx.moveTo(x,-1250);ctx.lineTo(x,1250);ctx.stroke()}
    for(let y=-1500;y<=1500;y+=90){ctx.beginPath();ctx.moveTo(-900,y);ctx.lineTo(900,y);ctx.stroke()}ctx.restore();
    particles.forEach((a,i)=>{const x=(a.x+Math.sin(t*.65+a.phase)*45+w*.025*t)%w,y=(a.y-t*a.speed+h*3)%h;ctx.globalAlpha=.16+.48*(.5+.5*Math.sin(t*1.7+a.phase));ctx.fillStyle=i%3?"#c8f7ff":pal[2];ctx.beginPath();ctx.arc(x,y,a.r,0,Math.PI*2);ctx.fill()});ctx.globalAlpha=1;
    // Moving orbital rings and a luminous central object.
    const ox=scene===1?540+Math.sin(t*1.2)*120:scene===2?540:540,oy=scene===1?770:scene===2?680:530;
    ctx.save();ctx.translate(ox,oy);ctx.rotate(t*.22);for(let j=0;j<3;j++){ctx.beginPath();ctx.ellipse(0,0,scene===1?280+j*55:210+j*42,scene===1?95+j*23:135+j*27,j*.55+t*.1,0,Math.PI*2);ctx.strokeStyle=pal[2];ctx.globalAlpha=.48-j*.1;ctx.lineWidth=4-j*.7;ctx.stroke()}ctx.globalAlpha=1;
    const orb=ctx.createRadialGradient(-50,-65,10,0,0,180);orb.addColorStop(0,"#ffffff");orb.addColorStop(.2,pal[2]);orb.addColorStop(1,pal[2]+"00");ctx.fillStyle=orb;ctx.beginPath();ctx.arc(0,0,180,0,Math.PI*2);ctx.fill();ctx.restore();
    if(scene===0){
      ctx.fillStyle=pal[2];ctx.font="700 25px Arial";ctx.fillText("AGENTLAR OFISI  /  MOTION LAB",540,245);
      const reveal=Math.min(1,Math.max(0,(local-.06)*2.5));ctx.save();ctx.globalAlpha=reveal;ctx.translate(0,Math.sin(local*Math.PI)*-55);
      ctx.fillStyle="#fff";ctx.font="900 92px Arial";const lineH=116,base=960-(lines.length-1)*lineH/2;lines.forEach((l,i)=>ctx.fillText(l,540,base+i*lineH));
      ctx.restore();
      ctx.fillStyle="rgba(235,247,255,.7)";ctx.font="500 28px Arial";ctx.fillText("G‘OYA HARAKATGA AYLANADI",540,1320);
      ctx.save();ctx.translate(540,1510);ctx.rotate((1-local)*-.22);roundedRect(ctx,-280,-5,560,10,5);ctx.fillStyle=pal[2];ctx.fill();ctx.restore();
    }else if(scene===1){
      ctx.fillStyle="#fff";ctx.font="900 62px Arial";ctx.fillText("HAR BIR KADR",540,1110);ctx.fillText("MAQSAD BILAN",540,1190);
      for(let i=0;i<3;i++){const x=170+i*370,y=1370-Math.max(0,Math.min(1,(local*2.3-i*.38)))*125;ctx.save();ctx.translate(x,y);ctx.rotate((i-1)*.08);roundedRect(ctx,-140,-95,280,190,26);ctx.fillStyle="rgba(255,255,255,.08)";ctx.fill();ctx.strokeStyle=pal[2];ctx.lineWidth=3;ctx.stroke();ctx.fillStyle=pal[2];ctx.font="800 24px Arial";ctx.fillText(["IDEA","DESIGN","MOTION"][i],0,0);ctx.restore()}
    }else if(scene===2){
      ctx.fillStyle="#fff";ctx.font="900 66px Arial";ctx.fillText("RITM. CHUQURLIK.",540,1080);ctx.fillText("TA’SIR.",540,1165);
      ctx.save();ctx.translate(540,1430);ctx.strokeStyle=pal[2];ctx.lineWidth=8;ctx.beginPath();for(let i=0;i<36;i++){const x=-390+i*22,y=Math.sin(i*.43+t*2)*75;if(i===0)ctx.moveTo(x,y);else ctx.lineTo(x,y)}ctx.stroke();ctx.restore();
      ctx.fillStyle="rgba(235,247,255,.72)";ctx.font="500 27px Arial";ctx.fillText("ANIMATSIYA • KOMPOZITSIYA • HIKOYA",540,1630);
    }else{
      const k=Math.min(1,local*2);ctx.globalAlpha=k;ctx.fillStyle="#fff";ctx.font="900 88px Arial";ctx.fillText("AGENTLAR",540,1040);ctx.fillText("OFISI",540,1140);
      ctx.fillStyle=pal[2];ctx.font="700 28px Arial";ctx.fillText("IDEA  /  DESIGN  /  MOTION",540,1250);
      ctx.globalAlpha=1;ctx.strokeStyle="rgba(255,255,255,.25)";ctx.lineWidth=2;roundedRect(ctx,220,1430,640,3,2);ctx.stroke();
    }
    // Four distinct scene cuts with a brief luminous transition.
    const edge=[2.8,5.8,8.8].find(v=>Math.abs(t-v)<.12);if(edge!==undefined){ctx.fillStyle="rgba(255,255,255,"+(.16*(1-Math.abs(t-edge)/.12))+")";ctx.fillRect(0,0,w,h)}
    ctx.fillStyle="rgba(230,242,255,.58)";ctx.font="500 20px Arial";ctx.fillText("CREATED WITH AGENTLAR OFISI",540,1810);
    if(t<duration)requestAnimationFrame(frame);
  }
  if(notice)notice.textContent="Professional motion-design video render qilinmoqda…";
  return await new Promise((resolve,reject)=>{
    recorder.ondataavailable=e=>{if(e.data?.size)chunks.push(e.data)};
    recorder.onerror=()=>{stream.getTracks().forEach(t=>t.stop());reject(Error("Video eksportida xatolik yuz berdi."))};
    recorder.onstop=()=>{stream.getTracks().forEach(t=>t.stop());const blob=new Blob(chunks,{type:recorder.mimeType||mimeType||"video/webm"});if(blob.size<30000){reject(Error("Video fayli to‘liq yozilmadi."));return}resolve({blob,mimeType:blob.type,fallback:true})};
    try{recorder.start(250);requestAnimationFrame(frame);setTimeout(()=>{if(recorder.state!=="inactive")recorder.stop()},duration*1000+700)}catch(e){stream.getTracks().forEach(t=>t.stop());reject(e)}
  });
}
async function generateChatVideo(prompt,notice){
  try{
    if(!chatPollenToken){
      if(notice)notice.textContent="AI video kvotasi ulanmagan. Professional motion-design render ishga tushmoqda…";
      const result=await generateFreeMotionVideo(prompt,notice);showChatVideo(result,notice);return;
    }
    let optimizedPrompt=prompt;
    try{const pr=await fetch("/api/video-prompt",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({prompt})});if(pr.ok){const pd=await pr.json();if(typeof pd.prompt==="string"&&pd.prompt.trim())optimizedPrompt=pd.prompt.trim()}}catch{}
    if(notice)notice.textContent="Bepul AI video modeli tekshirilmoqda…";
    const mr=await fetch("https://gen.pollinations.ai/video/models?free=true&limit=10",{headers:{Authorization:"Bearer "+chatPollenToken}});
    if(!mr.ok){let msg="HTTP "+mr.status;try{const er=await mr.json();msg=er.error?.message||er.message||msg}catch{}throw Error("AI video xizmati hozir mavjud emas: "+msg)}
    const md=await mr.json(),list=Array.isArray(md)?md:(md.models||md.data||[]);
    if(!list.length)throw Error("Pollinations hisobida bepul video modeli mavjud emas.");
    const entry=list.find(x=>{const ratios=x.aspect_ratios||x.aspectRatios||[];return !ratios.length||ratios.includes("9:16")})||list[0];
    const model=entry.id||entry.name||entry.model;
    if(!model)throw Error("Bepul model nomi aniqlanmadi.");
    const allowed=entry.allowed_durations||entry.allowedDurations||[];
    const min=Number(entry.min_duration||entry.minDuration||4),max=Number(entry.max_duration||entry.maxDuration||8);
    const duration=allowed.length?(allowed.includes(8)?8:allowed[0]):Math.max(min,Math.min(8,max));
    if(notice)notice.textContent="AI video yaratilmoqda…";
    const params=new URLSearchParams({model,duration:String(duration),aspectRatio:"9:16"});
    const r=await fetch("https://gen.pollinations.ai/video/"+encodeURIComponent(optimizedPrompt)+"?"+params,{headers:{Authorization:"Bearer "+chatPollenToken,"Prefer":"respond-async"}});
    let result=await readGeneratedVideo(r);
    if(result.jobId){if(notice)notice.textContent="Video navbatga qo‘yildi. Tayyorlanmoqda…";result=await pollChatVideoJob(result.jobId,chatPollenToken,notice)}
    if(result.url&&!/^https:\/\//i.test(result.url))throw Error("Video xizmati xavfsiz bo‘lmagan havola qaytardi.");
    showChatVideo(result,notice);
  }catch(e){
    if(notice)notice.textContent="AI video xizmati mavjud emas. Bepul motion-video zaxirasi ishga tushdi…";
    try{const result=await generateFreeMotionVideo(prompt,notice);showChatVideo(result,notice)}
    catch(fallbackError){if(notice)notice.textContent="Video yaratilmadi: "+fallbackError.message;else addTextMessage("Video yaratilmadi: "+fallbackError.message,"bot")}
  }
}
async function handleChatVideoOAuth(){
  const q=new URLSearchParams(location.search),code=q.get("code");if(!code)return;
  const state=q.get("state");if(state!==sessionStorage.getItem("chat_video_state")){history.replaceState({},"",location.pathname);addTextMessage("AI video ulanishi tekshiruvdan o‘tmadi. Qayta urinib ko‘ring.","bot");return}
  history.replaceState({},"",location.pathname);
  try{
    const verifier=sessionStorage.getItem("chat_video_verifier"),formData=new URLSearchParams({grant_type:"authorization_code",code,redirect_uri:location.origin+"/",code_verifier:verifier||""});
    const r=await fetch("https://enter.pollinations.ai/api/oauth/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:formData});
    const d=await r.json();if(!r.ok||!d.access_token)throw Error(d.error_description||d.error||"Token olinmadi");
    chatPollenToken=d.access_token;sessionStorage.setItem("pollen_access_token",chatPollenToken);sessionStorage.removeItem("chat_video_state");sessionStorage.removeItem("chat_video_verifier");
    const prompt=sessionStorage.getItem("chat_video_prompt");sessionStorage.removeItem("chat_video_prompt");
    if(prompt){const notice=addTextMessage("Pollinations ulandi. Video tayyorlanmoqda…","bot");await generateChatVideo(prompt,notice)}
  }catch(e){addTextMessage("AI video ulanish xatosi: "+e.message,"bot")}
}

function addExternalMediaHelp(kind,prompt){const el=document.createElement("div");el.className="message bot";const sender=document.createElement("div");sender.className="sender";sender.textContent=kind==="image"?"AI RASM":"AI VIDEO";const body=document.createElement("div");body.textContent=kind==="image"?"So‘rovingiz bo‘yicha rasm tayyorlanmoqda." :"Video so‘rovingiz agentlar tomonidan tahlil qilinib, yaratilmoqda.";el.append(sender,body);if(kind==="image"){const img=document.createElement("img");img.alt="AI yaratgan rasm";img.loading="lazy";img.style.maxWidth="100%";img.style.borderRadius="12px";img.style.display="block";img.style.marginTop="10px";img.src="https://image.pollinations.ai/prompt/"+encodeURIComponent(prompt)+"?width=768&height=1365";img.onerror=()=>{const fallback=document.createElement("a");fallback.href=img.src;fallback.target="_blank";fallback.rel="noopener noreferrer";fallback.textContent="Rasm havolasini ochish";fallback.style.color="var(--accent,#8ab4ff)";el.append(fallback)};el.append(img)}else{const notice=document.createElement("div");notice.textContent="AI video so‘rovingiz qabul qilindi…";el.append(notice);generateChatVideo(prompt,notice)}messages.appendChild(el);el.scrollIntoView({behavior:"smooth",block:"end"})}
function detectMediaIntent(text){const t=text.toLowerCase();if(/video|rolik|reels|motion design|animatsiya/i.test(t)&&!/tahlil|analiz|ko‘rib chiq|ko'rib chiq|montaj qil|kesib ber|subtitr|matnini chiqar/i.test(t))return"video";const action=/yarat|chiz|generatsiya|tayyorla|qilib ber|yasab ber|animatsiya qil|create|generate|make|render|tayyorlab ber|tashlab ber/i.test(t);if(!action)return null;if(/rasm|surat|poster|afisha|muqova|thumbnail|logo|illyustratsiya|illustration/i.test(t))return"image";return null}

function addEditorLink(){const el=document.createElement("div");el.className="message bot";const label=document.createElement("div");label.className="sender";label.textContent="BEPUL VIDEO MONTAJ";const local=document.createElement("a");local.href="/motion-studio.html";local.textContent="Agentlar Ofisi Motion Studio — animatsiyali rolik yaratish";local.style.color="var(--accent,#8ab4ff)";local.style.textDecoration="underline";const link=document.createElement("a");link.href="https://reframe-os.netlify.app/";link.target="_blank";link.rel="noopener noreferrer";link.textContent="Tayyor videoni montaj qilish va MP4 eksport";link.style.color="var(--accent,#8ab4ff)";link.style.textDecoration="underline";el.append(label,local,document.createElement("br"),link);messages.appendChild(el);el.scrollIntoView({behavior:"smooth",block:"end"})}
function addUserMessage(text,files){const el=document.createElement("div");el.className="message user";if(files.length){const grid=document.createElement("div");grid.className="sent-files";files.forEach(f=>{const u=URL.createObjectURL(f);if(f.type.startsWith("image/")){const im=document.createElement("img");im.src=u;im.alt=f.name;grid.appendChild(im)}else{const v=document.createElement("video");v.src=u;v.controls=true;grid.appendChild(v)}});el.appendChild(grid)}if(text){const t=document.createElement("div");t.textContent=text;el.appendChild(t)}messages.appendChild(el);el.scrollIntoView({behavior:"smooth",block:"end"})}
function renderPreview(){preview.replaceChildren();preview.hidden=!selectedFiles.length;selectedFiles.forEach((f,i)=>{const item=document.createElement("div");item.className="preview-item";const n=document.createElement("span");n.textContent=(f.type.startsWith("image/")?"🖼 ":"🎬 ")+f.name;const x=document.createElement("button");x.type="button";x.textContent="×";x.addEventListener("click",()=>{selectedFiles.splice(i,1);renderPreview()});item.append(n,x);preview.appendChild(item)})}
attachButton.addEventListener("click",()=>fileInput.click());fileInput.addEventListener("change",()=>{for(const f of [...fileInput.files]){if(selectedFiles.length>=MAX_FILES){addTextMessage("Bir xabarda ko‘pi bilan 4 ta fayl yuborish mumkin.","bot");break}if(!f.type.startsWith("image/")&&!f.type.startsWith("video/")){addTextMessage("Faqat rasm yoki video yuboring.","bot");continue}if(f.size>MAX_FILE){addTextMessage(f.name+" 20 MB dan katta. Kichikroq fayl tanlang.","bot");continue}selectedFiles.push(f)}fileInput.value="";renderPreview()});
function toBase64(f){return new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>ok(String(r.result).split(",")[1]);r.onerror=()=>no(Error("Faylni o‘qib bo‘lmadi."));r.readAsDataURL(f)})}
function setWorking(v){sendButton.disabled=v;attachButton.disabled=v;input.disabled=v;sendButton.textContent=v?"…":"↑"}
async function checkStatus(){try{const r=await fetch("/api/health",{cache:"no-store"});if(!r.ok)throw Error();const d=await r.json();statusText.textContent=!d.ai?"AI kalit yo‘q":d.persistence?"AI • Supabase":"AI ulangan";statusText.classList.toggle("online",!!d.ai)}catch{statusText.textContent="Server bilan aloqa yo‘q";statusText.classList.remove("online")}}
async function pollJob(id,notice){for(let i=0;i<450;i++){await new Promise(r=>setTimeout(r,2000));const r=await fetch("/api/jobs/"+encodeURIComponent(id),{cache:"no-store"}),d=await r.json();if(!r.ok)throw Error(d.error||"Vazifa holatini olishda xatolik");if(d.status==="completed")return d.result;if(d.status==="failed")throw Error(d.error||"Vazifa bajarilmadi.");if(d.progress)notice.textContent=(d.progress.agent||"BOSS")+" ishlayapti… ("+d.progress.current+"/"+d.progress.total+")"}throw Error("Vazifa 15 daqiqada yakunlanmadi.")}
form.addEventListener("submit",async e=>{e.preventDefault();const message=input.value.trim();if((!message&&!selectedFiles.length)||sendButton.disabled)return;const files=[...selectedFiles];addUserMessage(message,files);input.value="";selectedFiles=[];renderPreview();const mediaIntent=!files.length?detectMediaIntent(message):null;setWorking(true);const notice=addTextMessage("Fayllar yuborilmoqda, BOSS ularni ko‘rib chiqyapti…","bot");try{const attachments=await Promise.all(files.map(async f=>({name:f.name,mimeType:f.type,data:await toBase64(f)})));const r=await fetch("/api/boss",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({message:message||"Yuborilgan media faylni tahlil qil.",attachments})}),started=await r.json();if(!r.ok)throw Error(started.error||"Server xatosi");if(mediaIntent)addExternalMediaHelp(mediaIntent,message);const result=await pollJob(started.jobId,notice);notice.remove();addTextMessage(result.reply||"Javob olinmadi.","bot");if(files.some(f=>f.type.startsWith("video/")))addEditorLink()}catch(err){notice.textContent="Xatolik: "+err.message}finally{setWorking(false)}});
(async()=>{await bootSession();await handleChatVideoOAuth()})();setInterval(()=>{if(!appRoot.hidden)checkStatus()},60000);