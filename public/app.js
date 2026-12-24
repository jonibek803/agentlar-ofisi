const loginScreen=document.getElementById("login-screen"),loginForm=document.getElementById("login-form"),loginPassword=document.getElementById("login-password"),loginError=document.getElementById("login-error"),loginButton=document.getElementById("login-button"),appRoot=document.getElementById("app"),logoutButton=document.getElementById("logout");
const form=document.getElementById("chat"),input=document.getElementById("message"),messages=document.getElementById("messages"),statusText=document.getElementById("status"),sendButton=document.getElementById("send-button"),fileInput=document.getElementById("file-input"),attachButton=document.getElementById("attach-button"),preview=document.getElementById("attachment-preview");let selectedFiles=[];const MAX_FILE=25*1024*1024,MAX_FILES=4;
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
  const words=String(text||"").replace(/https?:\/\/\S+/g,"").trim().split(/\s+/),lines=[];let line="";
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
async function generateChatVideo(prompt,notice){
  try{
    let optimizedPrompt=prompt;
    if(notice)notice.textContent="Topshiriq mazmuni va sahnalari tahlil qilinmoqda…";
    const pr=await fetch("/api/video-prompt",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({prompt})});
    if(!pr.ok){let msg="Prompt tahlil qilinmadi.";try{const d=await pr.json();msg=d.error||msg}catch{}throw Error(msg)}
    const pd=await pr.json();
    if(typeof pd.prompt!=="string"||!pd.prompt.trim())throw Error("Video uchun sahna rejasi tayyorlanmadi.");
    optimizedPrompt=pd.prompt.trim();
    if(!chatPollenToken){if(notice){notice.textContent="Haqiqiy AI video uchun avval Pollinations hisobini ulash kerak. Bepul model va kvota mavjudligi xizmat hisobiga bog‘liq. ";const link=document.createElement("a");link.href="/motion-studio.html";link.textContent="AI video xizmatini ulash";link.style.color="var(--accent,#8ab4ff)";link.style.textDecoration="underline";notice.append(link);return}throw Error("Pollinations hisobi ulanmagan. Motion Studio orqali ulab ko‘ring.");}
    if(notice)notice.textContent="Bepul AI video modeli tekshirilmoqda…";
    const mr=await fetch("https://gen.pollinations.ai/video/models?free=true&limit=10",{headers:{Authorization:"Bearer "+chatPollenToken}});
    if(!mr.ok){let msg="HTTP "+mr.status;try{const er=await mr.json();msg=er.error?.message||er.message||msg}catch{}throw Error("AI video xizmati hozir mavjud emas: "+msg)}
    const md=await mr.json(),list=Array.isArray(md)?md:(md.models||md.data||[]);
    if(!list.length)throw Error("Sahna rejasi tayyor, ammo hisobda hozir ishlaydigan bepul AI video modeli yo‘q. Pollinations video uchun ijobiy Quest/bepul balans talab qilmoqda.");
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
    if(notice)notice.textContent="Video yaratilmadi: "+e.message;
    else addTextMessage("Video yaratilmadi: "+e.message,"bot");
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

async function generateChatMotionVideo(prompt,notice,container){
  let stream=null;
  try{
    notice.textContent="AI sahna rasmi tayyorlanmoqda. Bepul hamjamiyat navbati ishlatiladi…";
    const startedResponse=await fetch("/api/image-generate",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({prompt})});
    const started=await startedResponse.json();
    if(!startedResponse.ok)throw Error(started.error||"AI sahna rasmi yaratilmadi.");
    let completed=false;
    for(let i=0;i<455;i++){
      await new Promise(resolve=>setTimeout(resolve,2000));
      const response=await fetch("/api/image-jobs/"+encodeURIComponent(started.jobId),{cache:"no-store"}),job=await response.json();
      if(!response.ok)throw Error(job.error||"Rasm vazifasi topilmadi.");
      if(job.status==="failed")throw Error(job.error||"AI sahna rasmi yaratilmadi.");
      if(job.status==="completed"){completed=true;break}
      notice.textContent=job.progress||"AI sahna rasmi navbatda…";
    }
    if(!completed)throw Error("AI rasm navbati 15 daqiqada tugamadi.");
    const image=new Image();
    await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=()=>reject(Error("AI rasmni brauzerda ochib bo‘lmadi."));image.src="/api/image-jobs/"+encodeURIComponent(started.jobId)+"/file"});
    const W=1080,H=1920,seconds=10,canvas=document.createElement("canvas");canvas.width=W;canvas.height=H;
    const ctx=canvas.getContext("2d");
    if(!ctx||!canvas.captureStream||!("MediaRecorder"in window)){
      const img=document.createElement("img");img.src=image.src;img.alt="AI sahna rasmi";img.style.width="100%";img.style.borderRadius="12px";
      const link=document.createElement("a");link.href="/motion-studio.html";link.textContent="Rasm asosida motion video eksport qilish";link.style.color="var(--accent,#8ab4ff)";
      notice.textContent="Brauzer avtomatik video eksportni qo‘llamadi. AI sahna rasmi tayyor:";
      container.append(img,link);return;
    }
    function drawShot(progress){
      const shot=Math.min(3,Math.floor(progress*4)),local=progress*4-shot;
      const zoom=[1.035,1.12,1.19,1.09][shot]+local*.045;
      const panX=[-.035,.025,.045,-.02][shot]*W+Math.sin(local*Math.PI)*W*.012;
      const panY=[.018,-.025,.012,.03][shot]*H+Math.sin(local*Math.PI)*H*.01;
      const scale=Math.max(W/image.width,H/image.height)*zoom,iw=image.width*scale,ih=image.height*scale;
      ctx.drawImage(image,(W-iw)/2-panX,(H-ih)/2-panY,iw,ih);
    }
    function drawFrame(elapsed){
      const progress=Math.max(0,Math.min(1,elapsed/seconds));
      ctx.fillStyle="#050914";ctx.fillRect(0,0,W,H);
      const shotProgress=progress*4,shot=Math.min(3,Math.floor(shotProgress)),local=shotProgress-shot;
      drawShot(progress);
      if(local>.84&&shot<3){ctx.save();ctx.globalAlpha=(local-.84)/.16;drawShot(Math.min(.999,(shot+1)/4+.001));ctx.restore()}
      const shade=ctx.createLinearGradient(0,0,0,H);shade.addColorStop(0,"rgba(3,8,18,.22)");shade.addColorStop(.5,"rgba(3,8,18,0)");shade.addColorStop(1,"rgba(3,8,18,.35)");ctx.fillStyle=shade;ctx.fillRect(0,0,W,H);
      for(let i=0;i<54;i++){const x=(i*173+elapsed*(12+i%7)*3)%(W+20)-10,y=(i*317+Math.sin(elapsed*.7+i)*24)%(H+20)-10;ctx.globalAlpha=.12+.2*Math.abs(Math.sin(elapsed*.8+i));ctx.fillStyle=i%2?"#a9e8ff":"#c7a7ff";ctx.beginPath();ctx.arc(x,y,i%3+1,0,Math.PI*2);ctx.fill()}
      ctx.globalAlpha=1;
      const glow=ctx.createRadialGradient(W*(.2+.6*progress),H*.3,8,W*.5,H*.5,H*.7);glow.addColorStop(0,"rgba(85,190,255,.12)");glow.addColorStop(1,"rgba(85,190,255,0)");ctx.fillStyle=glow;ctx.fillRect(0,0,W,H);
    }
    const types=["video/mp4;codecs=avc1.42E01E","video/mp4","video/webm;codecs=vp9","video/webm;codecs=vp8","video/webm"],mime=types.find(type=>MediaRecorder.isTypeSupported(type))||"";
    stream=canvas.captureStream(30);
    const recorder=new MediaRecorder(stream,mime?{mimeType:mime,videoBitsPerSecond:8000000}:undefined),chunks=[];
    recorder.ondataavailable=event=>{if(event.data.size)chunks.push(event.data)};
    notice.textContent="AI rasm asosida 4 kadrli kamera harakati va motion effektlar render qilinmoqda…";
    const blob=await new Promise((resolve,reject)=>{
      recorder.onerror=()=>reject(Error("Motion video eksportida xatolik yuz berdi."));
      recorder.onstop=()=>resolve(new Blob(chunks,{type:recorder.mimeType||"video/webm"}));
      const startedAt=performance.now();recorder.start(200);
      function frame(now){const elapsed=(now-startedAt)/1000;drawFrame(Math.min(seconds,elapsed));notice.textContent="Motion video tayyorlanmoqda: "+Math.min(100,Math.round(elapsed/seconds*100))+"%";if(elapsed<seconds)requestAnimationFrame(frame);else recorder.stop()}
      requestAnimationFrame(frame);
    });
    stream.getTracks().forEach(track=>track.stop());stream=null;
    if(blob.size<10000)throw Error("Video fayli juda kichik qaytdi.");
    const url=URL.createObjectURL(blob),video=document.createElement("video");video.src=url;video.controls=true;video.playsInline=true;video.style.width="100%";video.style.maxWidth="420px";video.style.borderRadius="12px";video.style.display="block";video.style.marginTop="10px";
    const link=document.createElement("a");link.href=url;link.download="agentlar-ofisi-motion."+(blob.type.includes("mp4")?"mp4":"webm");link.textContent="Motion videoni saqlash ("+(blob.type.includes("mp4")?"MP4":"WebM")+")";link.style.display="block";link.style.marginTop="8px";link.style.color="var(--accent,#8ab4ff)";
    notice.textContent="Motion video tayyor: AI sahna rasmi, 4 xil kamera kadri va harakat effektlari. Bu generativ AI footage emas, AI rasm asosidagi motion dizayn.";
    container.append(video,link);
  }catch(error){notice.textContent="Motion video yaratilmadi: "+error.message}
  finally{if(stream)stream.getTracks().forEach(track=>track.stop())}
}

function addExternalMediaHelp(kind,prompt){const el=document.createElement("div");el.className="message bot";const sender=document.createElement("div");sender.className="sender";sender.textContent=kind==="image"?"AI RASM":kind==="motion"?"AI MOTION VIDEO":"AI VIDEO";const body=document.createElement("div");body.textContent=kind==="image"?"So‘rovingiz bo‘yicha rasm tayyorlanmoqda.":kind==="motion"?"AI sahna rasmi asosida motion video tayyorlanmoqda.":"Video so‘rovingiz agentlar tomonidan tahlil qilinib, yaratilmoqda.";el.append(sender,body);if(kind==="motion"){const notice=document.createElement("div");notice.textContent="AI rasm va motion effektlar. Prompt hamjamiyat serveriga yuboriladi; anonim matnli promptlar LAION bilan ulashilishi mumkin.";el.append(notice);messages.appendChild(el);el.scrollIntoView({behavior:"smooth",block:"end"});generateChatMotionVideo(prompt,notice,el);return}if(kind==="image"){const notice=document.createElement("div");notice.textContent="Bepul AI rasm navbatga qo‘yilmoqda. Eslatma: prompt hamjamiyat serveriga yuboriladi; anonim matnli promptlar LAION bilan ulashilishi mumkin.";el.append(notice);(async()=>{try{const r=await fetch("/api/image-generate",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({prompt})});const started=await r.json();if(!r.ok)throw Error(started.error||"Rasm yaratilmadi.");for(let i=0;i<455;i++){await new Promise(resolve=>setTimeout(resolve,2000));const check=await fetch("/api/image-jobs/"+encodeURIComponent(started.jobId),{cache:"no-store"});const d=await check.json();if(!check.ok)throw Error(d.error||"Rasm vazifasi topilmadi.");if(d.status==="failed")throw Error(d.error||"Rasm yaratilmadi.");if(d.status==="completed"){const img=document.createElement("img");img.alt="AI yaratgan rasm";img.loading="lazy";img.style.maxWidth="100%";img.style.borderRadius="12px";img.style.display="block";img.style.marginTop="10px";const fileUrl="/api/image-jobs/"+encodeURIComponent(started.jobId)+"/file";img.src=fileUrl;const link=document.createElement("a");link.href=fileUrl;link.target="_blank";link.rel="noopener noreferrer";link.textContent="Rasmni to‘liq ochish / saqlash";link.style.color="var(--accent,#8ab4ff)";link.style.display="block";link.style.marginTop="8px";notice.remove();el.append(img,link);return}notice.textContent=d.progress||"AI rasm tayyorlanmoqda…"}throw Error("Rasm navbati 15 daqiqada tugamadi. Keyinroq qayta urinib ko‘ring.")}catch(err){notice.textContent="Rasm yaratilmadi: "+err.message}})()}else{const notice=document.createElement("div");notice.textContent="AI video so‘rovingiz qabul qilindi…";el.append(notice);generateChatVideo(prompt,notice)}messages.appendChild(el);el.scrollIntoView({behavior:"smooth",block:"end"})}
function detectMediaIntent(text){const t=text.toLowerCase(),analysis=/tahlil|analiz|ko‘rib chiq|ko'rib chiq|montaj qil|kesib ber|subtitr|matnini chiqar/i.test(t);if(!analysis&&/motion\s*(design|dizayn|video)|motion dizayn|animatsiya|animatsion rolik/i.test(t))return"motion";if(!analysis&&/video|rolik|reels/i.test(t))return"video";const action=/yarat|chiz|generatsiya|tayyorla|qilib ber|yasab ber|animatsiya qil|create|generate|make|render|tayyorlab ber|tashlab ber/i.test(t);if(!action)return null;if(/rasm|surat|poster|afisha|muqova|thumbnail|logo|illyustratsiya|illustration/i.test(t))return"image";return null}

function addEditorLink(autoImported=false){const el=document.createElement("div");el.className="message bot";const label=document.createElement("div");label.className="sender";label.textContent="VIDEO MONTAJ";const local=document.createElement("a");local.href="/motion-studio.html";local.textContent=autoImported?"Motion Studio — yuborgan videongiz avtomatik ochiladi":"Motion Studio — videoni tanlab montaj qiling";local.style.color="var(--accent,#8ab4ff)";local.style.textDecoration="underline";el.append(label,local);messages.appendChild(el);el.scrollIntoView({behavior:"smooth",block:"end"})}
function addUserMessage(text,files){const el=document.createElement("div");el.className="message user";if(files.length){const grid=document.createElement("div");grid.className="sent-files";files.forEach(f=>{const u=URL.createObjectURL(f);if(f.type.startsWith("image/")){const im=document.createElement("img");im.src=u;im.alt=f.name;grid.appendChild(im)}else{const v=document.createElement("video");v.src=u;v.controls=true;grid.appendChild(v)}});el.appendChild(grid)}if(text){const t=document.createElement("div");t.textContent=text;el.appendChild(t)}messages.appendChild(el);el.scrollIntoView({behavior:"smooth",block:"end"})}
function renderPreview(){preview.replaceChildren();preview.hidden=!selectedFiles.length;selectedFiles.forEach((f,i)=>{const item=document.createElement("div");item.className="preview-item";const n=document.createElement("span");n.textContent=(f.type.startsWith("image/")?"🖼 ":"🎬 ")+f.name;const x=document.createElement("button");x.type="button";x.textContent="×";x.addEventListener("click",()=>{selectedFiles.splice(i,1);renderPreview()});item.append(n,x);preview.appendChild(item)})}
attachButton.addEventListener("click",()=>fileInput.click());fileInput.addEventListener("change",()=>{for(const f of [...fileInput.files]){if(selectedFiles.length>=MAX_FILES){addTextMessage("Bir xabarda ko‘pi bilan 4 ta fayl yuborish mumkin.","bot");break}if(!f.type.startsWith("image/")&&!f.type.startsWith("video/")){addTextMessage("Faqat rasm yoki video yuboring.","bot");continue}if(f.size>MAX_FILE){addTextMessage(f.name+" 25 MB dan katta. Kichikroq fayl tanlang.","bot");continue}selectedFiles.push(f)}fileInput.value="";renderPreview()});
function toBase64(f){return new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>ok(String(r.result).split(",")[1]);r.onerror=()=>no(Error("Faylni o‘qib bo‘lmadi."));r.readAsDataURL(f)})}
function saveVideoForStudio(file,prompt){return new Promise((resolve,reject)=>{if(!("indexedDB"in window))return reject(Error("Brauzerda mahalliy video saqlash mavjud emas."));const request=indexedDB.open("agentlar-ofisi-media",1);request.onupgradeneeded=()=>{const db=request.result;if(!db.objectStoreNames.contains("media"))db.createObjectStore("media")};request.onerror=()=>reject(request.error||Error("Mahalliy saqlash ochilmadi."));request.onsuccess=()=>{const db=request.result;try{const tx=db.transaction("media","readwrite");tx.objectStore("media").put({file,name:file.name,type:file.type,prompt:String(prompt||"").slice(0,1000),createdAt:Date.now()},"pending-video");tx.oncomplete=()=>{db.close();resolve(true)};tx.onerror=()=>{db.close();reject(tx.error||Error("Videoni saqlab bo‘lmadi."))}}catch(error){db.close();reject(error)}}})}

function setWorking(v){sendButton.disabled=v;attachButton.disabled=v;input.disabled=v;sendButton.textContent=v?"…":"↑"}
async function checkStatus(){try{const r=await fetch("/api/health",{cache:"no-store"});if(!r.ok)throw Error();const d=await r.json();statusText.textContent=!d.ai?"AI kalit yo‘q":d.persistence?"AI • Supabase":"AI ulangan";statusText.classList.toggle("online",!!d.ai)}catch{statusText.textContent="Server bilan aloqa yo‘q";statusText.classList.remove("online")}}
async function pollJob(id,notice){for(let i=0;i<450;i++){await new Promise(r=>setTimeout(r,2000));const r=await fetch("/api/jobs/"+encodeURIComponent(id),{cache:"no-store"}),d=await r.json();if(!r.ok)throw Error(d.error||"Vazifa holatini olishda xatolik");if(d.status==="completed")return d.result;if(d.status==="failed")throw Error(d.error||"Vazifa bajarilmadi.");if(d.progress)notice.textContent=(d.progress.agent||"BOSS")+" ishlayapti… ("+d.progress.current+"/"+d.progress.total+")"}throw Error("Vazifa 15 daqiqada yakunlanmadi.")}
form.addEventListener("submit",async e=>{e.preventDefault();const message=input.value.trim();if((!message&&!selectedFiles.length)||sendButton.disabled)return;const files=[...selectedFiles],videoFile=files.find(f=>f.type.startsWith("video/"));addUserMessage(message,files);input.value="";selectedFiles=[];renderPreview();const mediaIntent=!files.length?detectMediaIntent(message):null;setWorking(true);const notice=addTextMessage("Fayllar yuborilmoqda, BOSS ularni ko‘rib chiqyapti…","bot");let videoSaved=false;try{if(videoFile){try{await saveVideoForStudio(videoFile,message);videoSaved=true}catch(error){console.warn("Video Motion Studio uchun saqlanmadi:",error.message)}}if(mediaIntent){notice.remove();addExternalMediaHelp(mediaIntent,message);return}const attachments=await Promise.all(files.map(async f=>({name:f.name,mimeType:f.type,data:await toBase64(f)})));const r=await fetch("/api/boss",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({message:message||"Yuborilgan media faylni tahlil qil.",attachments})}),started=await r.json();if(!r.ok)throw Error(started.error||"Server xatosi");const result=await pollJob(started.jobId,notice);notice.remove();addTextMessage(result.reply||"Javob olinmadi.","bot");if(videoFile)addEditorLink(videoSaved)}catch(err){notice.textContent="Xatolik: "+err.message}finally{setWorking(false)}});
(async()=>{await bootSession();await handleChatVideoOAuth()})();setInterval(()=>{if(!appRoot.hidden)checkStatus()},60000);