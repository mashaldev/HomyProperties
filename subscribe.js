/* Homy updates pop-up: "No Thanks" / "Allow", then an email step. Shown once per browser session.
   Set CONFIG.webhookUrl to your n8n webhook: each sign-up is POSTed there as JSON
   (event, email, marketing_consent, consent_text, consent_time, page).
   While it is empty, visitors are told sign-up is not active and nothing is saved. */
(function(){
  "use strict";
  var CONFIG={webhookUrl:"https://miral.app.n8n.cloud/webhook/ea14320a-e46d-4b2b-b6e3-bcf0b07d755c",delay:25000};
  var TEXT="Send me the latest property updates from Homy Properties";

  if(window.top!==window.self) return;   /* never inside the embedded floor plan */
  function has(n){return document.cookie.split("; ").indexOf(n+"=1")>-1}
  function set(n,days){document.cookie=n+"=1; path=/; SameSite=Lax"+(days?"; max-age="+days*86400:"")}

  var css=
  ".hs{position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:1900;box-sizing:border-box;width:min(540px,calc(100vw - 28px));max-height:calc(100vh - 28px);overflow:auto;display:flex;gap:20px;align-items:flex-start;background:#fff;color:#0b1b3a;border:1px solid #e3eaf2;border-radius:18px;padding:22px;box-shadow:0 18px 50px rgba(11,27,58,.28);font-family:'Instrument Sans',system-ui,sans-serif}" +
  ".hs *{box-sizing:border-box}.hs img{width:112px;height:auto;flex:none;margin-top:4px}.hs-body{flex:1;min-width:0}" +
  ".hs h2{margin:0 0 6px;font-size:18px;line-height:1.3;font-weight:700;color:#0b1b3a}" +
  ".hs p{margin:0 0 14px;font-size:14.5px;line-height:1.5;color:#5f6f82}" +
  ".hs input{width:100%;height:46px;padding:0 14px;border-radius:12px;border:1.5px solid #cfd9e6;font:inherit;font-size:16px;color:#0b1b3a;background:#fff}" +
  ".hs input:focus{outline:none;border-color:#1E5FA8;box-shadow:0 0 0 3px rgba(30,95,168,.15)}" +
  ".hs .hs-msg{margin:6px 0 8px;min-height:20px;font-size:12.5px;color:#c4382b}" +
  ".hs-row{display:flex;justify-content:flex-end;gap:10px}" +
  ".hs button{height:44px;padding:0 22px;border-radius:12px;border:1.5px solid transparent;background:transparent;color:#1E5FA8;font:inherit;font-size:14.5px;font-weight:600;cursor:pointer}" +
  ".hs button.main{background:#1E5FA8;color:#fff}.hs button.main:hover{background:#174f8f}.hs button:disabled{opacity:.5}" +
  ".hs button:focus-visible{outline:2px solid #1E5FA8;outline-offset:2px}" +
  "@media (max-width:520px){.hs{flex-direction:column;gap:12px;padding:18px}.hs img{width:96px;margin:0}.hs-body{width:100%;flex:none}}";

  function show(){
    if(has("homy_subscribed")||has("homy_popup_seen")) return;
    set("homy_popup_seen");
    var st=document.createElement("style");st.textContent=css;document.head.appendChild(st);
    var box=document.createElement("div");
    box.className="hs";box.setAttribute("role","dialog");box.setAttribute("aria-label","Homy Properties updates");
    box.innerHTML='<img src="logo.png" alt="Homy Properties"><div class="hs-body"></div>';
    document.body.appendChild(box);
    var body=box.querySelector(".hs-body");
    function close(){box.remove()}

    body.innerHTML='<h2>Get property updates</h2><p>We’d like to send you the latest listings, project news and offers from Homy Properties.</p>'+
      '<div class="hs-row"><button type="button" data-no>No Thanks</button><button type="button" class="main" data-yes>Allow</button></div>';
    body.querySelector("[data-no]").onclick=close;
    body.querySelector("[data-yes]").onclick=emailStep;

    function emailStep(){
      body.innerHTML='<h2>Add your email address</h2><p>We will send you the latest property updates from Homy Properties. You can unsubscribe at any time.</p>'+
        '<form novalidate><input type="email" name="email" autocomplete="email" placeholder="name@example.com" aria-label="Email address" maxlength="80">'+
        '<p class="hs-msg" role="status"></p><div class="hs-row"><button type="button" data-no>Cancel</button><button type="submit" class="main">Subscribe</button></div></form>';
      var form=body.querySelector("form"),input=form.querySelector("input"),msg=form.querySelector(".hs-msg"),go=form.querySelector(".main");
      form.querySelector("[data-no]").onclick=close;
      input.focus();
      form.onsubmit=function(e){
        e.preventDefault();
        var email=input.value.trim().toLowerCase();
        if(!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)){msg.textContent="Please enter a valid email address.";return}
        if(!CONFIG.webhookUrl){msg.textContent="Email sign-up is not active yet. Your address was not saved.";return}
        go.disabled=true;msg.textContent="";
        var now=new Date().toISOString();
        fetch(CONFIG.webhookUrl,{method:"POST",headers:{"Content-Type":"application/json"},
          body:JSON.stringify({event:"newsletter_signup",email:email,marketing_consent:true,consent_text:TEXT,consent_time:now,page:location.href})})
        .then(function(r){
          if(!r.ok) throw new Error(r.status);
          set("homy_subscribed",365);
          body.innerHTML='<h2>Thank you!</h2><p style="margin:0">You are subscribed to Homy Properties updates.</p>';
          setTimeout(close,3000);
        }).catch(function(){go.disabled=false;msg.textContent="Something went wrong. Please try again."});
      };
    }
  }
  setTimeout(show,CONFIG.delay);
})();
