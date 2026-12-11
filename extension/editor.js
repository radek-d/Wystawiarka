const local = location.protocol === "http:" && location.hostname === "127.0.0.1" &&
  location.pathname === "/gallery/editor.html" && window.parent !== window ? window.parent.mikisellerGallery : null;
const get=id=>document.getElementById(id);
const photo=get("photo"), mask=get("mask");
const ctx=photo.getContext("2d",{willReadFrequently:true}), paint=mask.getContext("2d",{willReadFrequently:true});
let original, job, bounds, last, pointer;
let photoIndex = 0, requestedIndex = null, requestSerial = 0, items = [];
const photoStates = new Map();
let edited = false, downloading = false;
const history = [], future = [];
let rectangleStart, maskBeforeRectangle;
function snapshot() {
  history.push(ctx.getImageData(0,0,photo.width,photo.height));
  if (history.length > 5) history.shift();
  future.length = 0;
  updateHistory();
}
function updateHistory() {
  get("undo").disabled = history.length === 0;
  get("redo").disabled = future.length === 0;
}
function restore(from, to) {
  if (!from.length) return;
  to.push(ctx.getImageData(0,0,photo.width,photo.height));
  ctx.putImageData(from.pop(),0,0);
  clearMask();
  edited = true;
  updateHistory();
  updateSaveState();
}
function point(e) {
  const box = mask.getBoundingClientRect();
  return {x:(e.clientX-box.left)*mask.width/box.width, y:(e.clientY-box.top)*mask.height/box.height};
}
function showMagnifier(e) {
  const lens = get("magnifier");
  if (!get("magnify").checked) { lens.hidden = true; return; }
  const pos = point(e), brush = Number(get("brush").value), scale = mask.width / mask.getBoundingClientRect().width;
  const source = Math.max(16, 60 * scale);
  const lensContext = lens.getContext("2d");
  lensContext.clearRect(0,0,130,130);
  lensContext.drawImage(photo,pos.x-source/2,pos.y-source/2,source,source,0,0,130,130);
  lensContext.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#ca82ff";
  lensContext.beginPath(); lensContext.arc(65,65,Math.min(55,brush*scale/source*65),0,Math.PI*2); lensContext.stroke();
  lens.style.left = Math.max(0,Math.min(innerWidth-140,e.clientX+20)) + "px";
  lens.style.top = Math.max(0,Math.min(innerHeight-140,e.clientY+20)) + "px";
  lens.hidden = false;
}

const say=text=>get("status").textContent=text;
function clearMask() {
  paint.clearRect(0,0,mask.width,mask.height);
  bounds=last=null;pointer=undefined;
  get("clear").disabled=get("apply").disabled=true;
}
function stroke(e) {
  const box=mask.getBoundingClientRect(), scale=mask.width/box.width;
  const x=(e.clientX-box.left)*scale,y=(e.clientY-box.top)*mask.height/box.height;
  const r=Number(get("brush").value)*scale/2;
  paint.globalCompositeOperation=get("erase").checked?"destination-out":"source-over";
  paint.strokeStyle=paint.fillStyle=getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#ca82ff";
  paint.lineWidth=2*r;paint.lineCap="round";
  paint.beginPath();
  if(last){paint.moveTo(last.x,last.y);paint.lineTo(x,y);paint.stroke();}
  paint.beginPath();paint.arc(x,y,r,0,Math.PI*2);paint.fill();
  paint.globalCompositeOperation="source-over";
  bounds=bounds||[x,y,x,y];
  bounds=[Math.min(bounds[0],x-r),Math.min(bounds[1],y-r),Math.max(bounds[2],x+r),Math.max(bounds[3],y+r)];
  last={x,y};get("clear").disabled=get("apply").disabled=false;
  get("save").disabled=true;
  updateSaveState();
}
mask.onpointerdown=e=>{
  if(pointer!==undefined||e.button!==0)return;
  pointer=e.pointerId;mask.setPointerCapture(pointer);
  if(get("tool").value === "rectangle") {
    rectangleStart = point(e);
    maskBeforeRectangle = paint.getImageData(0,0,mask.width,mask.height);
  } else stroke(e);
};
mask.onpointermove=e=>{
  showMagnifier(e);
  if(e.pointerId!==pointer)return;
  if(rectangleStart) {
    const current=point(e);
    paint.putImageData(maskBeforeRectangle,0,0);
    paint.globalCompositeOperation=get("erase").checked?"destination-out":"source-over";
    paint.fillStyle=getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#ca82ff";
    paint.fillRect(rectangleStart.x,rectangleStart.y,current.x-rectangleStart.x,current.y-rectangleStart.y);
    paint.globalCompositeOperation="source-over";
    bounds=[0,0,mask.width,mask.height];
    get("clear").disabled=get("apply").disabled=false;
    get("save").disabled=true;
    updateSaveState();
  } else stroke(e);
};
mask.onpointerleave=()=>{get("magnifier").hidden=true;};
mask.onlostpointercapture=()=>{last=null;pointer=undefined;rectangleStart=maskBeforeRectangle=null;};
get("undo").onclick=()=>restore(history,future);
get("redo").onclick=()=>restore(future,history);
get("zoom").oninput=event=>{
  get("zoom-value").textContent=event.target.value+"%";
  get("frame").style.width=(Math.min(photo.width,900)*Number(event.target.value)/100)+"px";
};
get("magnify").onchange=()=>{get("magnifier").hidden=true;};
document.addEventListener("keydown", event=>{
  if(downloading) return;
  if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==="z") {
    event.preventDefault();
    if(event.shiftKey) restore(future,history); else restore(history,future);
  } else if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==="y") {
    event.preventDefault();restore(future,history);
  } else if((event.key==="["||event.key==="]") && !["INPUT","TEXTAREA","SELECT"].includes(event.target.tagName)) {
    const brush=get("brush");brush.value=Math.max(2,Math.min(60,Number(brush.value)+(event.key==="]"?2:-2)));
    event.preventDefault();
  }
});
function updateSaveState() {
  const changed = edited || get("brighten").checked;
  get("reset").disabled = !changed;
  get("save").disabled = !changed || !!bounds;
  const otherChanged = [...photoStates.entries()].some(([index,state]) => index !== photoIndex && (state.edited || state.brightened));
  get("save-all").disabled = !changed && !otherChanged;
  get("use-photo").disabled = !original || !!bounds;
  get("use-all-photos").disabled = !changed && !otherChanged;
}
get("brighten").onchange=()=>{
  photo.style.filter = get("brighten").checked ? "brightness(1.12)" : "";
  updateSaveState();
};
get("clear").onclick=()=>{clearMask();updateSaveState();};
get("apply").onclick=()=>{
  if (!bounds) return;
  const x=Math.max(0,Math.floor(bounds[0])-2), y=Math.max(0,Math.floor(bounds[1])-2);
  const w=Math.min(mask.width,Math.ceil(bounds[2])+2)-x, h=Math.min(mask.height,Math.ceil(bounds[3])+2)-y;
  try {
    const pixels=ctx.getImageData(x,y,w,h), selection=paint.getImageData(x,y,w,h);
    const result=fillMaskedArea(pixels,selection);
    snapshot();
    ctx.putImageData(result,x,y);
  } catch (error) {say("Nie udało się usunąć zaznaczenia: "+error.message);return;}
  clearMask();
  edited = true;
  updateSaveState();
  say("Sprawdź efekt. Możesz poprawić kolejny fragment lub pobrać kopię.");
};
get("reset").onclick=()=>{
  snapshot();
  ctx.clearRect(0,0,photo.width,photo.height);
  ctx.drawImage(original,0,0);
  clearMask();
  edited = false;
  get("brighten").checked = false;
  photo.style.filter = "";
  updateSaveState();
  say("Przywrócono oryginał.");
};
async function downloadPhoto(blob, filename, waitForCompletion = false) {
  const url = URL.createObjectURL(blob);
  try {
    if (local) {
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      link.click();
    } else {
      const id = await chrome.downloads.download({url, filename, saveAs:false, conflictAction:"uniquify"});
      if (waitForCompletion) await waitForDownload(id);
    }
  } finally { setTimeout(() => URL.revokeObjectURL(url), 60000); }
}

get("save").onclick=async()=>{
  try {
    let output = photo;
    if (get("brighten").checked) {
      output = document.createElement("canvas");
      output.width = photo.width;
      output.height = photo.height;
      const outputContext = output.getContext("2d");
      outputContext.filter = "brightness(1.12)";
      outputContext.drawImage(photo,0,0);
    }
    const blob=await new Promise(resolve=>output.toBlob(resolve,"image/png"));
    if (!blob) throw new Error("Nie udało się przygotować pliku.");
    await downloadPhoto(blob, job.filename);
    say("Przekazano do pobrania: "+job.filename+" · "+photo.width+" × "+photo.height+" px");
  } catch {say("Nie udało się zapisać obrazu. Spróbuj ponownie.");}
};

function waitForDownload(id) {
  return new Promise((resolve,reject)=>{
    let finished=false, timer;
    const finish=error=>{
      if(finished)return;
      finished=true;
      clearTimeout(timer);
      chrome.downloads.onChanged.removeListener(onChange);
      if(error)reject(new Error(error)); else resolve();
    };
    const onChange=delta=>{
      if(delta.id!==id || !delta.state)return;
      if(delta.state.current==="complete") finish();
      else if(delta.state.current==="interrupted") finish(delta.error?.current || "Pobieranie przerwano.");
    };
    chrome.downloads.onChanged.addListener(onChange);
    timer=setTimeout(()=>finish("Przekroczono czas pobierania."),120000);
    chrome.downloads.search({id}).then(items=>{
      const item=items[0];
      if(!item)finish("Nie znaleziono pobieranego pliku.");
      else if(item.state==="complete")finish();
      else if(item.state==="interrupted")finish(item.error || "Pobieranie przerwano.");
    }).catch(error=>finish(error.message));
  });
}
async function photoBlob(state) {
  const canvas=document.createElement("canvas");
  canvas.width=state.pixels.width;
  canvas.height=state.pixels.height;
  canvas.getContext("2d").putImageData(state.pixels,0,0);
  let output=canvas;
  if(state.brightened) {
    output=document.createElement("canvas");
    output.width=canvas.width;output.height=canvas.height;
    const outputContext=output.getContext("2d");
    outputContext.filter="brightness(1.12)";
    outputContext.drawImage(canvas,0,0);
  }
  const blob=await new Promise(resolve=>output.toBlob(resolve,"image/png"));
  if(!blob)throw new Error("Nie udało się przygotować pliku.");
  return blob;
}
if (local) {
  get("use-in-offer").hidden = false;
  async function sendEdits(all) {
    savePhotoState();
    const changed = [...photoStates.entries()].filter(([index, state]) =>
      all ? state.edited || state.brightened : index === photoIndex);
    if (changed.some(([, state]) => state.bounds)) {
      say("Najpierw usuń lub wyczyść zaznaczenie.");
      return;
    }
    try {
      const photos = [];
      for (const [index, state] of changed) photos.push({index, blob: await photoBlob(state)});
      window.parent.postMessage({type:"mikiseller-use-edited-photos",photos}, location.origin);
      say("Przekazano do oferty: " + photos.length + " zdjęć.");
    } catch (error) { say(error.message); }
  }
  get("use-photo").onclick = () => sendEdits(false);
  get("use-all-photos").onclick = () => sendEdits(true);
}
get("save-all").onclick=async()=>{
  if(downloading) return;
  requestSerial++;
  requestedIndex=null;
  savePhotoState();
  const pending=[...photoStates.entries()].filter(([,state])=>state.bounds).map(([index])=>index+1);
  if(pending.length) {
    say("Najpierw usuń lub wyczyść zaznaczenie na zdjęciach: "+pending.join(", ")+".");
    return;
  }
  const changed=[...photoStates.entries()].filter(([,state])=>state.edited || state.brightened).sort((a,b)=>a[0]-b[0]);
  if(!changed.length) {say("Brak edytowanych zdjęć do pobrania.");return;}
  downloading=true;
  const controls=[...document.querySelectorAll("button,input,select")];
  const previous=controls.map(element=>element.disabled);
  controls.forEach(element=>element.disabled=true);
  mask.style.pointerEvents="none";
  let count=0;
  const failures=[];
  try {
    for(const [index,state] of changed) {
      say("Pobieram edytowane zdjęcie "+(index+1)+" ("+(count+failures.length+1)+" z "+changed.length+")…");
      try {
        const blob=await photoBlob(state);
        await downloadPhoto(blob, state.filename, true);
        count++;
      } catch {failures.push(index+1);}
    }
    say("Pobrano "+count+" z "+changed.length+" edytowanych zdjęć."+
      (failures.length ? " Nie udało się pobrać: "+failures.join(", ")+"." : ""));
  } finally {
    downloading=false;
    controls.forEach((element,i)=>element.disabled=previous[i]);
    mask.style.pointerEvents="";
    updateSaveState();
  }
};

function validSource(raw) {
  try {
    const source = new URL(raw);
    return source.protocol === "https:" && /(^|\.)(media-amazon\.com|ssl-images-amazon\.com|images-amazon\.com|amazon\.com|amazon\.pl)$/i.test(source.hostname);
  } catch { return false; }
}
function setAccent(value) {
  const accent = /^#[0-9a-f]{6}$/i.test(value || "") ? value : "#ca82ff";
  const r=parseInt(accent.slice(1,3),16),g=parseInt(accent.slice(3,5),16),b=parseInt(accent.slice(5,7),16);
  document.documentElement.style.setProperty("--accent", accent);
  document.documentElement.style.setProperty("--accent-ink", (r*299+g*587+b*114)/1000>155 ? "#180b24" : "#ffffff");
}
if (local) local.storage.get("appearance").then(({appearance})=>setAccent(appearance?.accent)).catch(()=>setAccent());
else {
  chrome.storage.local.get("appearance").then(({appearance})=>setAccent(appearance?.accent)).catch(()=>setAccent());
  chrome.storage.onChanged.addListener((changes, area)=>{
    if(area === "local" && changes.appearance) setAccent(changes.appearance.newValue?.accent);
  });
}
function savePhotoState() {
  if (!original) return;
  photoStates.set(photoIndex, {
    pixels:ctx.getImageData(0,0,photo.width,photo.height),
    selection:paint.getImageData(0,0,mask.width,mask.height),
    original, filename:job.filename, edited, bounds:bounds && [...bounds],
    brightened:get("brighten").checked, history:[...history], future:[...future]
  });
}
function selectThumbnail(index) {
  get("gallery-strip").querySelectorAll("button").forEach((button,i)=>{
    button.setAttribute("aria-pressed",String(i === index));
  });
}
function showState(index, state) {
  photoIndex=index; job.filename=state.filename; original=state.original;
  photo.width=mask.width=state.pixels.width;
  photo.height=mask.height=state.pixels.height;
  ctx.putImageData(state.pixels,0,0);
  paint.putImageData(state.selection,0,0);
  bounds=state.bounds && [...state.bounds];
  last=null; pointer=undefined; rectangleStart=maskBeforeRectangle=null;
  edited=state.edited;
  history.splice(0,history.length,...state.history);
  future.splice(0,future.length,...state.future);
  get("brighten").checked=state.brightened;
  photo.style.filter=state.brightened ? "brightness(1.12)" : "";
  get("clear").disabled=get("apply").disabled=!bounds;
  updateHistory(); updateSaveState();
  get("frame").hidden=false;
  get("frame").style.width=(Math.min(photo.width,900,Math.max(240,get("viewport").clientWidth))*Number(get("zoom").value)/100)+"px";
  get("brighten").disabled=false;
  get("magnifier").hidden=true;
  selectThumbnail(index);
  say("Zdjęcie "+(index+1)+" · "+photo.width+" × "+photo.height+" px");
}
async function openPhoto(index, url, filename, serial = requestSerial) {
  if (!validSource(url) || !/^\d+-\d{8}\.png$/.test(filename)) throw new Error("Nieprawidłowe dane zdjęcia.");
  let blob;
  if (local) blob = await local.fetchImage(url);
  else {
    const response=await fetch(url,{credentials:"omit"});
    if(!response.ok) throw new Error("Nie udało się pobrać zdjęcia.");
    blob = await response.blob();
  }
  const bitmap=await createImageBitmap(blob);
  if (serial !== requestSerial) {bitmap.close();return;}
  const savedEdit = local?.editedPhoto(items[index]?.id);
  const editedBitmap = savedEdit ? await createImageBitmap(savedEdit) : null;
  if (serial !== requestSerial) {bitmap.close();editedBitmap?.close();return;}
  savePhotoState();
  photo.width=mask.width=bitmap.width; photo.height=mask.height=bitmap.height;
  ctx.drawImage(editedBitmap || bitmap,0,0);
  editedBitmap?.close();
  const state={
    pixels:ctx.getImageData(0,0,photo.width,photo.height),
    selection:paint.getImageData(0,0,mask.width,mask.height),
    original:bitmap, filename, edited:!!savedEdit, bounds:null, brightened:false, history:[], future:[]
  };
  photoStates.set(index,state);
  requestedIndex=null;
  showState(index,state);
}
const AMAZON_PARENT_ORIGIN_RE = /^https:\/\/(?:[a-z0-9-]+\.)?amazon\.(?:pl|de|com|co\.uk|fr|it|es|nl|se|com\.be|ie|ca|com\.mx|com\.br|co\.jp|in|com\.au|sg|ae|sa|eg|com\.tr|co\.za|cn)$/i;
let parentOrigin = null;

function isAllowedParentOrigin(origin) {
  if (typeof origin !== "string" || !origin) return false;
  if (local) return origin === location.origin;
  return AMAZON_PARENT_ORIGIN_RE.test(origin);
}

function resolveParentOrigin(paramOrigin) {
  if (local) return isAllowedParentOrigin(location.origin) ? location.origin : null;
  if (document.referrer) {
    try {
      const refOrigin = new URL(document.referrer).origin;
      if (isAllowedParentOrigin(refOrigin)) return refOrigin;
    } catch {}
  }
  if (paramOrigin) {
    try {
      const parsedOrigin = new URL(paramOrigin).origin;
      if (isAllowedParentOrigin(parsedOrigin)) return parsedOrigin;
    } catch {}
  }
  return null;
}

function choosePhoto(index) {
  requestSerial++;
  if (index === photoIndex && original) {requestedIndex=null;return;}
  requestedIndex=index;
  const cached=photoStates.get(index);
  if(cached) {
    savePhotoState();
    requestedIndex=null;
    showState(index,cached);
    return;
  }
  if (!parentOrigin) {
    requestedIndex=null;
    say("Brak zweryfikowanego źródła oferty.");
    return;
  }
  say("Wczytuję zdjęcie "+(index+1)+"…");
  window.parent.postMessage({type:"tomify-photo-request",index}, parentOrigin);
}
window.addEventListener("message",async event=>{
  if(event.source !== window.parent || event.data?.type !== "tomify-photo-response" || event.data.index !== requestedIndex) return;
  if(!parentOrigin || event.origin !== parentOrigin || !isAllowedParentOrigin(event.origin)) return;
  if(!event.data.url) {requestedIndex=null;say("Brak dużej wersji tego zdjęcia.");return;}
  const serial = requestSerial;
  try {await openPhoto(event.data.index,event.data.url,event.data.filename,serial);}
  catch {if(serial===requestSerial){requestedIndex=null;say("Nie udało się otworzyć tego zdjęcia.");}}
});
(async()=>{
  const params=new URLSearchParams(location.hash.slice(1));
  parentOrigin=resolveParentOrigin(params.get("origin"));
  job={url:params.get("url"),filename:params.get("filename")};
  if(!validSource(job.url) || !/^\d+-\d{8}\.png$/.test(job.filename))throw Error();
  try {items=JSON.parse(params.get("items")||"[]");} catch {items=[];}
  if(!Array.isArray(items)) items=[];
  items=items.filter(item=>item && validSource(item.preview));
  const index=Number(params.get("index"));
  photoIndex=Number.isInteger(index) && index>=0 && index<items.length ? index : 0;
  const strip=get("gallery-strip");
  for(const [i,item] of items.entries()){
    const button=document.createElement("button");
    button.type="button";button.setAttribute("aria-label","Edytuj zdjęcie "+(i+1));
    const image=document.createElement("img");image.alt="";
    if (local) local.display(image, item.preview); else image.src=item.preview;
    button.append(image,document.createTextNode("Zdjęcie "+(i+1)));
    button.onclick=()=>choosePhoto(i);
    strip.append(button);
  }
  strip.hidden=items.length<2;
  await openPhoto(photoIndex,job.url,job.filename);
})().catch(()=>say("Nie udało się otworzyć zdjęcia. Wróć do oferty i otwórz edytor ponownie."));

