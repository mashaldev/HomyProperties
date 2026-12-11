/* Homy viewing booking: calendar -> time slot -> details -> queue token (e.g. HOMY-0042).

   Usage: any link or button with data-book="Property title (Location)" opens the booking window.
   Or call HomyBooking.open("Property title (Location)") from your own code.

   DEMO MODE (default): bookings are saved in this browser's localStorage, so two visitors do NOT see
   each other's bookings. For the real version set CONFIG.webhookUrl to your n8n webhook: every booking
   is POSTed there as JSON (token, date, time, listing, name, phone, backupPhone, email, marketing_consent) so n8n can save the lead
   in the CRM, mark the slot as taken and send the confirmation message. */
(function(){
  "use strict";

  var CONFIG = {
    webhookUrl: "https://miral.app.n8n.cloud/webhook/homy-leads-v2",                       /* n8n webhook URL; leave empty for demo mode */
    slots: ["10:00","11:00","12:00","13:00","14:00","15:00","16:00","17:00"],   /* 24h "HH:MM", edit freely */
    closedWeekdays: [5],                  /* 0 = Sunday ... 5 = Friday (office closed on Fridays) */
    monthsAhead: 3,                       /* how many months forward visitors can book */
    tokenPrefix: "HOMY-"
  };

  var BKEY = "homy:bookings", SKEY = "homy:bookingSeq";
  var MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
  var DAYS = ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"];

  function esc(t){return String(t).replace(/[&<>"']/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]})}
  function pad(n,w){n=String(n);while(n.length<w)n="0"+n;return n}
  function key(d){return d.getFullYear()+"-"+pad(d.getMonth()+1,2)+"-"+pad(d.getDate(),2)}
  function sod(d){return new Date(d.getFullYear(),d.getMonth(),d.getDate())}
  function nice(d){return d.toLocaleDateString("en-GB",{weekday:"long",day:"numeric",month:"long",year:"numeric"})}
  function t12(s){var p=s.split(":"),h=+p[0];return (h%12||12)+":"+p[1]+" "+(h<12?"AM":"PM")}

  function loadBookings(){try{var a=JSON.parse(localStorage.getItem(BKEY)||"[]");return Array.isArray(a)?a:[]}catch(e){return[]}}
  function saveBooking(b){
    var a=loadBookings();a.push(b);
    try{localStorage.setItem(BKEY,JSON.stringify(a))}catch(e){}
  }
  function nextToken(){
    var n=0;
    try{n=parseInt(localStorage.getItem(SKEY)||"0",10)||0}catch(e){}
    n=Math.max(n,loadBookings().length)+1;
    try{localStorage.setItem(SKEY,String(n))}catch(e){}
    return CONFIG.tokenPrefix+pad(n,4);
  }
  function isTaken(dk,tm){return loadBookings().some(function(b){return b.date===dk&&b.time===tm})}

  /* ---------- styles ---------- */
  var css =
  ".hb{position:fixed;inset:0;z-index:2000;display:flex;align-items:center;justify-content:center;padding:16px;font-family:'Instrument Sans',system-ui,sans-serif;color:#0b1b3a}" +
  ".hb[hidden]{display:none}" +
  ".hb *{box-sizing:border-box}" +
  ".hb-back{position:absolute;inset:0;background:rgba(11,27,58,.55)}" +
  ".hb-panel{position:relative;width:100%;max-width:820px;max-height:calc(100vh - 32px);overflow:auto;background:#fff;border-radius:22px;box-shadow:0 24px 70px rgba(11,27,58,.35);padding:28px}" +
  ".hb-x{position:absolute;top:14px;right:14px;width:40px;height:40px;border-radius:50%;border:0;background:#F3F6FA;color:#0b1b3a;font-size:24px;line-height:1;cursor:pointer}" +
  ".hb-x:hover{background:#e3eaf2}" +
  ".hb h2{margin:0 44px 4px 0;font-size:24px;font-weight:700;letter-spacing:-.02em}" +
  ".hb-for{margin:0 0 20px;color:#5f6f82;font-size:15px}.hb-for b{color:#1E5FA8;font-weight:600}" +
  ".hb-two{display:grid;grid-template-columns:1.15fr 1fr;gap:26px}" +
  ".hb-cal{border:1px solid #e3eaf2;border-radius:16px;padding:16px}" +
  ".hb-nav{display:flex;align-items:center;justify-content:space-between;margin-bottom:12px}" +
  ".hb-nav b{font-size:16px;font-weight:600}" +
  ".hb-nav button{width:38px;height:38px;border-radius:10px;border:1px solid #e3eaf2;background:#fff;color:#1E5FA8;font-size:18px;cursor:pointer}" +
  ".hb-nav button:disabled{opacity:.35;cursor:not-allowed}.hb-nav button:not(:disabled):hover{background:#eef4fb}" +
  ".hb-grid{display:grid;grid-template-columns:repeat(7,1fr);gap:4px;text-align:center}" +
  ".hb-dow{font-size:12px;font-weight:600;color:#5f6f82;padding:6px 0}" +
  ".hb-day{aspect-ratio:1;min-height:38px;border:1.5px solid transparent;border-radius:10px;background:transparent;font:inherit;font-size:14.5px;font-weight:500;color:#0b1b3a;cursor:pointer}" +
  ".hb-day:not(:disabled):hover{background:#eef4fb}" +
  ".hb-day:disabled{color:#b7c1cf;cursor:not-allowed;text-decoration:line-through;text-decoration-color:rgba(183,193,207,.6)}" +
  ".hb-day.today{border-color:#2EC4B6;font-weight:700}" +
  ".hb-day.sel,.hb-day.sel:hover{background:#1E5FA8;color:#fff;border-color:#1E5FA8}" +
  ".hb-day.pad{visibility:hidden;pointer-events:none}" +
  ".hb-side h3{margin:0 0 12px;font-size:16px;font-weight:600}" +
  ".hb-hint{margin:0;padding:18px;border-radius:14px;background:#F3F6FA;color:#5f6f82;font-size:14.5px;line-height:1.5}" +
  ".hb-slots{display:grid;grid-template-columns:repeat(2,1fr);gap:8px}" +
  ".hb-slot{height:44px;border-radius:12px;border:1.5px solid #1E5FA8;background:#fff;color:#1E5FA8;font:inherit;font-weight:600;font-size:14.5px;cursor:pointer}" +
  ".hb-slot:not(:disabled):hover{background:#eef4fb}" +
  ".hb-slot.sel,.hb-slot.sel:hover{background:#1E5FA8;color:#fff}" +
  ".hb-slot:disabled{border-color:#e3eaf2;background:#F3F6FA;color:#aab4c2;cursor:not-allowed}" +
  ".hb-slot small{display:block;font-size:10.5px;font-weight:500;line-height:1}" +
  ".hb-legend{margin:12px 0 0;font-size:12.5px;color:#5f6f82}" +
  ".hb-foot{display:flex;justify-content:flex-end;gap:10px;margin-top:22px}" +
  ".hb-btn{display:inline-flex;align-items:center;justify-content:center;height:48px;padding:0 26px;border-radius:12px;border:1.5px solid #1E5FA8;background:#1E5FA8;color:#fff;font:inherit;font-weight:600;font-size:15px;cursor:pointer;text-decoration:none}" +
  ".hb-btn:hover:not(:disabled){background:#174f8f}.hb-btn:disabled{opacity:.45;cursor:not-allowed}" +
  ".hb-btn.line{background:#fff;color:#1E5FA8}.hb-btn.line:hover:not(:disabled){background:#eef4fb}" +
  ".hb-sum{display:flex;flex-wrap:wrap;gap:8px 18px;margin:0 0 18px;padding:14px 16px;border-radius:14px;background:#e9f9f7;border:1px solid rgba(46,196,182,.45);font-size:14.5px}" +
  ".hb-sum span b{font-weight:600}" +
  ".hb-form{display:grid;gap:14px;max-width:460px}" +
  ".hb-field label{display:block;margin:0 0 6px;font-size:13.5px;font-weight:600}" +
  ".hb-field input{width:100%;height:48px;padding:0 14px;border-radius:12px;border:1.5px solid #cfd9e6;font:inherit;font-size:15.5px;color:#0b1b3a;background:#fff}" +
  ".hb-field input:focus{outline:none;border-color:#1E5FA8;box-shadow:0 0 0 3px rgba(30,95,168,.15)}" +
  ".hb-field.bad input{border-color:#c4382b}" +
  ".hb-err{display:none;margin:5px 0 0;font-size:12.5px;color:#c4382b}.hb-field.bad .hb-err{display:block}" +
  ".hb-ck{display:flex;align-items:flex-start;gap:12px;padding:12px 14px;border:1.5px solid #e3eaf2;border-radius:12px;font-size:13.5px;line-height:1.4;cursor:pointer}" +
  ".hb-ck input{flex:none;width:22px;height:22px;margin:0;accent-color:#1E5FA8;cursor:pointer}" +
  ".hb-ck:has(input:checked){border-color:#1E5FA8;background:#f2f7fd}" +
  ".hb-done{text-align:center;padding:8px 0 4px}" +
  ".hb-tick{width:60px;height:60px;margin:0 auto 14px;border-radius:50%;background:#2EC4B6;color:#fff;display:flex;align-items:center;justify-content:center}" +
  ".hb-tick svg{width:30px;height:30px;fill:none;stroke:currentColor;stroke-width:3;stroke-linecap:round;stroke-linejoin:round}" +
  ".hb-token{display:inline-block;margin:6px 0 18px;padding:12px 26px;border-radius:14px;background:#0b1b3a;color:#fff;font-size:30px;font-weight:700;letter-spacing:.06em}" +
  ".hb-rows{max-width:420px;margin:0 auto 20px;text-align:left;border:1px solid #e3eaf2;border-radius:14px;overflow:hidden}" +
  ".hb-rows div{display:flex;justify-content:space-between;gap:16px;padding:12px 16px;font-size:14.5px;border-top:1px solid #e3eaf2}" +
  ".hb-rows div:first-child{border-top:0}.hb-rows dt{color:#5f6f82}.hb-rows dd{margin:0;font-weight:600;text-align:right}" +
  ".hb-note{margin:0 auto 22px;max-width:440px;font-size:16px;font-weight:400;line-height:1.6;color:#0b1b3a}.hb-note b{font-weight:400;word-break:break-all}.hb-note a{color:#1E5FA8;font-weight:400;text-decoration:none;white-space:nowrap}" +
  ".hb button:focus-visible,.hb input:focus-visible{outline:2px solid #1E5FA8;outline-offset:2px}" +
  "html.hb-lock{overflow:hidden}" +
  "@media (max-width:700px){.hb{padding:0;align-items:flex-end}.hb-panel{max-width:none;max-height:92vh;border-radius:22px 22px 0 0;padding:22px 18px 26px}.hb-two{grid-template-columns:1fr;gap:18px}.hb h2{font-size:21px}.hb-foot .hb-btn{flex:1}}";
  var st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);

  /* ---------- state + dom ---------- */
  var root, panel, lastFocus, S;

  function build(){
    root = document.createElement("div");
    root.className = "hb"; root.hidden = true;
    root.setAttribute("role","dialog"); root.setAttribute("aria-modal","true"); root.setAttribute("aria-labelledby","hbTitle");
    root.innerHTML = '<div class="hb-back" data-close></div><div class="hb-panel" id="hbPanel"></div>';
    document.body.appendChild(root);
    panel = root.querySelector("#hbPanel");
    root.addEventListener("click", onClick);
    root.addEventListener("input", function(e){var f=e.target.closest(".hb-field");if(f)f.classList.remove("bad")});
    document.addEventListener("keydown", function(e){
      if(root.hidden) return;
      if(e.key==="Escape"){close();return}
      if(e.key==="Tab"){
        var f=[].slice.call(panel.querySelectorAll("button:not(:disabled),input,a[href]")).filter(function(x){return x.offsetParent!==null});
        if(!f.length) return;
        var a=f[0],z=f[f.length-1];
        if(e.shiftKey&&document.activeElement===a){e.preventDefault();z.focus()}
        else if(!e.shiftKey&&document.activeElement===z){e.preventDefault();a.focus()}
      }
    });
  }

  function open(label){
    if(!root) build();
    lastFocus = document.activeElement;
    var now = sod(new Date());
    S = {step:"pick", label:label||"", view:new Date(now.getFullYear(),now.getMonth(),1), date:null, time:null, token:null, form:{name:"",phone:"",backup:"",contact:"",updates:false}};
    root.hidden = false;
    document.documentElement.classList.add("hb-lock");
    render();
  }
  function close(){
    if(!root) return;
    root.hidden = true;
    document.documentElement.classList.remove("hb-lock");
    if(lastFocus && document.body.contains(lastFocus)) lastFocus.focus();
  }

  function dayDisabled(d){
    var today = sod(new Date());
    if(d < today) return true;
    if(CONFIG.closedWeekdays.indexOf(d.getDay())>-1) return true;
    /* today with every slot already past */
    if(key(d)===key(today) && !CONFIG.slots.some(function(s){return slotOpen(d,s)})) return true;
    return false;
  }
  function slotOpen(d,s){
    if(key(d)!==key(sod(new Date()))) return true;
    var p=s.split(":"),n=new Date();
    return (+p[0])*60+(+p[1]) > n.getHours()*60+n.getMinutes();
  }

  function calendarHTML(){
    var v=S.view, today=sod(new Date()), first=new Date(v.getFullYear(),v.getMonth(),1);
    var lead=(first.getDay()+6)%7, total=new Date(v.getFullYear(),v.getMonth()+1,0).getDate();
    var minView=new Date(today.getFullYear(),today.getMonth(),1);
    var maxView=new Date(today.getFullYear(),today.getMonth()+CONFIG.monthsAhead,1);
    var h='<div class="hb-cal"><div class="hb-nav"><button type="button" data-nav="-1" aria-label="Previous month"'+(v<=minView?" disabled":"")+'>&#8249;</button><b aria-live="polite">'+MONTHS[v.getMonth()]+' '+v.getFullYear()+'</b><button type="button" data-nav="1" aria-label="Next month"'+(v>=maxView?" disabled":"")+'>&#8250;</button></div><div class="hb-grid">';
    DAYS.forEach(function(d){h+='<div class="hb-dow">'+d+'</div>'});
    for(var i=0;i<lead;i++) h+='<button class="hb-day pad" type="button" tabindex="-1" aria-hidden="true"></button>';
    for(var n=1;n<=total;n++){
      var d=new Date(v.getFullYear(),v.getMonth(),n), k=key(d), dis=dayDisabled(d);
      h+='<button type="button" class="hb-day'+(k===key(today)?" today":"")+(S.date===k?" sel":"")+'" data-date="'+k+'"'+(dis?" disabled":"")+' aria-label="'+esc(nice(d))+(dis?" (unavailable)":"")+'" aria-pressed="'+(S.date===k)+'">'+n+'</button>';
    }
    return h+'</div></div>';
  }
  function slotsHTML(){
    if(!S.date) return '<div class="hb-side"><h3>Choose a time</h3><p class="hb-hint">Pick an available day on the calendar to see the time slots. We are closed on Fridays.</p></div>';
    var d=parse(S.date), h='<div class="hb-side"><h3>'+esc(nice(d))+'</h3><div class="hb-slots" role="group" aria-label="Time slots">';
    CONFIG.slots.forEach(function(s){
      var taken=isTaken(S.date,s), past=!slotOpen(d,s), dis=taken||past;
      h+='<button type="button" class="hb-slot'+(S.time===s?" sel":"")+'" data-time="'+s+'"'+(dis?" disabled":"")+' aria-pressed="'+(S.time===s)+'">'+t12(s)+(taken?"<small>Booked</small>":"")+'</button>';
    });
    return h+'</div><p class="hb-legend">Greyed-out slots are already booked.</p></div>';
  }
  function parse(k){var p=k.split("-");return new Date(+p[0],+p[1]-1,+p[2])}

  function render(){
    var h='<button class="hb-x" type="button" data-close aria-label="Close booking window">&times;</button>';
    if(S.step==="pick"){
      h+='<h2 id="hbTitle">Book a visit</h2><p class="hb-for">'+(S.label?'For <b>'+esc(S.label)+'</b>':'Choose a day and time that suits you.')+'</p>'+
         '<div class="hb-two">'+calendarHTML()+slotsHTML()+'</div>'+
         '<div class="hb-foot"><button class="hb-btn" type="button" data-go="details"'+(S.date&&S.time?"":" disabled")+'>Continue</button></div>';
    }else if(S.step==="details"){
      var f=S.form;
      h+='<h2 id="hbTitle">Your details</h2><p class="hb-for">Almost done. Tell us how to reach you.</p>'+
         '<div class="hb-sum"><span><b>Date:</b> '+esc(nice(parse(S.date)))+'</span><span><b>Time:</b> '+t12(S.time)+'</span>'+(S.label?'<span><b>Property:</b> '+esc(S.label)+'</span>':'')+'</div>'+
         '<form class="hb-form" id="hbForm" novalidate>'+
         '<div class="hb-field"><label for="hbName">Full name</label><input id="hbName" name="name" autocomplete="name" value="'+esc(f.name)+'"><p class="hb-err">Please enter your name.</p></div>'+
         '<div class="hb-field"><label for="hbPhone">Phone number</label><input id="hbPhone" name="phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="+92 3XX XXXXXXX" value="'+esc(f.phone)+'"><p class="hb-err">Please enter a valid phone number.</p></div>'+
         '<div class="hb-field"><label for="hbBackup">Backup number <span style="font-weight:400;color:#5f6f82">(optional)</span></label><input id="hbBackup" name="backup" type="tel" inputmode="tel" autocomplete="off" placeholder="+92 3XX XXXXXXX" value="'+esc(f.backup)+'"><p class="hb-err">Please enter a valid backup number, or leave it empty.</p></div>'+
         '<div class="hb-field"><label for="hbContact">Email address</label><input id="hbContact" name="contact" type="email" inputmode="email" autocomplete="email" placeholder="name@example.com" value="'+esc(f.contact)+'"><p class="hb-err">Please enter a valid email address.</p></div>'+
         '<label class="hb-ck" for="hbUpdates"><input type="checkbox" id="hbUpdates" name="updates"'+(f.updates?" checked":"")+'><span>Yes, send me the latest property updates from Homy Properties. You can unsubscribe at any time.</span></label>'+
         '<div class="hb-foot" style="justify-content:flex-start;margin-top:6px"><button class="hb-btn line" type="button" data-go="pick">Back</button><button class="hb-btn" type="submit" id="hbSubmit">Confirm booking</button></div></form>';
    }else{
      h+='<div class="hb-done"><div class="hb-tick"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></div>'+
         '<h2 id="hbTitle" style="margin-right:0;margin-bottom:14px">Request received</h2>'+
         '<p class="hb-note">Your reference is <b>'+esc(S.token)+'</b>. We have received your visit request and our team will contact you to confirm. Questions? Call <a href="tel:+923181118989">+92 318 111 8989</a>.</p>'+
         (window.HomySend&&S.wa?'<p class="hb-note" style="margin-bottom:14px">Want to confirm faster? Send your booking details to our team on WhatsApp.</p><a class="hb-btn" style="display:inline-flex;align-items:center;justify-content:center;text-decoration:none;margin-bottom:10px" target="_blank" rel="noopener" href="'+esc(HomySend.whatsappUrl(S.wa))+'">Send on WhatsApp</a><br>':'')+
         '<button class="hb-btn line" type="button" data-close>Done</button></div>';
    }
    panel.innerHTML=h;
    var focus = panel.querySelector(S.step==="details"?"#hbName":".hb-day.sel,.hb-day:not(:disabled):not(.pad),.hb-btn,.hb-x");
    if(focus) focus.focus({preventScroll:true});
  }

  function validate(){
    var f=S.form, ok=true;
    var mark=function(id,bad){var el=panel.querySelector("#"+id).closest(".hb-field");el.classList.toggle("bad",bad);if(bad)ok=false};
    var digits=function(s){return s.replace(/\D/g,"")};
    mark("hbName", f.name.trim().length<2);
    mark("hbPhone", digits(f.phone).length<10);
    mark("hbBackup", f.backup.trim()!=="" && digits(f.backup).length<10);
    mark("hbContact", !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.contact.trim()));
    if(!ok){var b=panel.querySelector(".hb-field.bad input");if(b)b.focus()}
    return ok;
  }
  function submit(){
    if(isTaken(S.date,S.time)){S.time=null;S.step="pick";render();return}   /* slot got taken meanwhile */
    var rec={token:nextToken(),date:S.date,time:S.time,listing:S.label,name:S.form.name.trim(),phone:S.form.phone.trim(),backupPhone:S.form.backup.trim(),email:S.form.contact.trim(),createdAt:new Date().toISOString()};
    rec.marketing_consent=!!S.form.updates;
    rec.consent_text=S.form.updates?"Send me the latest property updates from Homy Properties":null;
    rec.consent_time=S.form.updates?rec.createdAt:null;
    rec.event="viewing_booked";
    var btn=panel.querySelector("#hbSubmit"); if(btn){if(btn.disabled)return;btn.disabled=true;btn.textContent="Sending…"}
    fetch(CONFIG.webhookUrl,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(rec),keepalive:true})
      .then(function(r){if(!r.ok)throw 0;return r.json()})
      .then(function(res){rec.token=res.token||rec.token;saveBooking(rec);S.token=rec.token;finish(rec)})
      .catch(function(){if(btn){btn.disabled=false;btn.textContent="Confirm booking"}
        alert("Sorry, your booking could not be sent. Please try again or call +92 318 111 8989.")});
  }
  function finish(rec){
    /* tell the team by email (EmailJS, set up in assets/js/homy-send.js); the visitor never sees an error from this */
    S.wa="Hello Homy Properties, I have booked a viewing.\nToken: "+rec.token+"\nProperty: "+(rec.listing||"Not selected")+"\nDate: "+nice(new Date(rec.date+"T00:00:00"))+"\nTime: "+t12(rec.time)+"\nName: "+rec.name+"\nPhone: "+rec.phone+"\nEmail: "+rec.email;
    if(window.HomySend&&HomySend.emailReady()){
      HomySend.email({name:rec.name,phone:rec.phone,email:rec.email,topic:"Viewing booking "+rec.token,message:S.wa.replace("Hello Homy Properties, I have booked a viewing.\n","")}).catch(function(){});
    }
    S.step="done";render();
  }

  function readForm(){
    var g=function(id){var el=panel.querySelector("#"+id);return el?el.value:""};
    if(panel.querySelector("#hbForm")) S.form={name:g("hbName"),phone:g("hbPhone"),backup:g("hbBackup"),contact:g("hbContact"),updates:!!(panel.querySelector("#hbUpdates")||{}).checked};
  }

  function onClick(e){
    var t=e.target;
    if(t.hasAttribute("data-close")||t.closest("[data-close]")){close();return}
    var nav=t.closest("[data-nav]");
    if(nav){S.view=new Date(S.view.getFullYear(),S.view.getMonth()+(+nav.dataset.nav),1);render();return}
    var day=t.closest("[data-date]");
    if(day&&!day.disabled){
      var dd=day.dataset.date; if(S.date!==dd){S.date=dd;S.time=null}
      render();return
    }
    var slot=t.closest("[data-time]");
    if(slot&&!slot.disabled){S.time=slot.dataset.time;render();return}
    var go=t.closest("[data-go]");
    if(go&&!go.disabled){readForm();S.step=go.dataset.go;render();return}
    if(t.closest("#hbSubmit")){e.preventDefault();readForm();if(validate())submit()}
  }
  document.addEventListener("submit",function(e){
    if(e.target&&e.target.id==="hbForm"){e.preventDefault();readForm();if(validate())submit()}
  });

  /* any [data-book] element opens the window (works for links rendered later too) */
  document.addEventListener("click",function(e){
    var b=e.target.closest&&e.target.closest("[data-book]");
    if(!b) return;
    e.preventDefault();
    open(b.getAttribute("data-book"));
  });

  window.HomyBooking={open:open,close:close,config:CONFIG};
})();
