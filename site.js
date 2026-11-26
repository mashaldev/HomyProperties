/* Shared header (inner pages) + footer (all pages). Edit the details here once. */
(function(){
  var SITE={
    phones:[{label:"+92 318 111 8989",href:"tel:+923181118989"},{label:"+92 301 588 1114",href:"tel:+923015881114"}],
    email:"marketinghomy@gmail.com",
    address:"Office 101, Square 5, Gate 1, B-17, Islamabad, Pakistan",
    hours:["Sat - Thur: 9:00 AM - 6:00 PM","Friday - Closed"],
    social:{youtube:"https://www.youtube.com/@HomyTeampakistan",facebook:"https://www.facebook.com/homyproperties",instagram:"https://www.instagram.com/homy_properties/",whatsapp:"https://wa.me/923181118989"},
    whatsappLabel:"+92 318 1118989"
  };
  var path=(location.pathname.split("/").pop()||"index.html").toLowerCase();
  var cur=function(f){return path===f?' aria-current="page"':''};
  var PROJECTS=[["pasban-business-centre.html","Pasban Business Centre"],["business-square.html","Business Square"]];
  var links=[["index.html","Home"],["how-it-works.html","How It Works"],["listings.html","Listings"],["projects.html","Projects",PROJECTS],["about.html","About Us"],["contact.html","Contact Us"]];
  var inProjects=path==="projects.html"||PROJECTS.some(function(p){return p[0]===path});
  var isCur=function(l){return l[2]?inProjects:path===l[0]};
  var logo='<img src="logo.png" alt="Homy Properties - Connecting Dots">';

  var hd=document.getElementById("siteHeader");
  if(hd){
    var CUR=' aria-current="page"';
    var li=links.map(function(l){
      if(!l[2])return '<li><a href="'+l[0]+'"'+(isCur(l)?CUR:'')+'>'+l[1]+'</a></li>';
      var sub=l[2].map(function(c){return '<a href="'+c[0]+'"'+(path===c[0]?CUR:'')+'>'+c[1]+'</a>'}).join("");
      return '<li class="sp-dd"><a href="'+l[0]+'"'+(isCur(l)?CUR:'')+' aria-haspopup="true">'+l[1]+'<svg class="sp-chev" viewBox="0 0 12 8" aria-hidden="true"><path d="m1 1.5 5 5 5-5"/></svg></a><div class="sp-dd-menu">'+sub+'</div></li>';
    }).join("");
    var ml=links.map(function(l){
      var a='<a href="'+l[0]+'"'+(isCur(l)?CUR:'')+'>'+l[1]+'</a>';
      if(l[2])a+=l[2].map(function(c){return '<a class="sub" href="'+c[0]+'"'+(path===c[0]?CUR:'')+'>'+c[1]+'</a>'}).join("");
      return a;
    }).join("");
    hd.className="sp-header";
    hd.innerHTML='<div class="sp-bar"><a class="sp-logo" href="index.html" aria-label="Homy Properties home">'+logo+'</a>'+
      '<ul class="sp-links">'+li+'</ul>'+
      '<div class="sp-side"><a href="listings.html?saved=1">Favourites<span class="sp-fav" id="spFav" hidden>0</span></a><a class="sp-cta" href="contact.html">Let\u2019s Work Together!</a>'+
      '<button class="sp-burger" id="spBurger" type="button" aria-label="Open menu" aria-expanded="false"><span></span></button></div>'+
      '<nav class="sp-mnav" aria-label="Mobile menu">'+ml+'<a href="listings.html?saved=1">Favourites</a></nav></div>';
    var b=document.getElementById("spBurger");
    var set=function(o){hd.classList.toggle("open",o);b.setAttribute("aria-expanded",o);b.setAttribute("aria-label",o?"Close menu":"Open menu")};
    b.addEventListener("click",function(){set(!hd.classList.contains("open"))});
    hd.querySelector(".sp-mnav").addEventListener("click",function(e){if(e.target.closest("a"))set(false)});
    addEventListener("keydown",function(e){if(e.key==="Escape")set(false)});
    var paintFav=function(){var n=0;try{n=JSON.parse(localStorage.getItem("homy:favourites")||"[]").length}catch(e){}var c=document.getElementById("spFav");c.textContent=n;c.hidden=!n};
    paintFav();addEventListener("homy:favs",paintFav);addEventListener("storage",paintFav);
  }

  var ft=document.getElementById("siteFooter");
  if(ft){
    var I={
      yt:'<svg viewBox="0 0 24 24"><path d="M23 7.2a3 3 0 0 0-2.1-2.1C19 4.6 12 4.6 12 4.6s-7 0-8.9.5A3 3 0 0 0 1 7.2C.5 9.1.5 12 .5 12s0 2.9.5 4.8a3 3 0 0 0 2.1 2.1c1.9.5 8.9.5 8.9.5s7 0 8.9-.5a3 3 0 0 0 2.1-2.1c.5-1.9.5-4.8.5-4.8s0-2.9-.5-4.8ZM9.7 15.1V8.9l5.4 3.1-5.4 3.1Z"/></svg>',
      fb:'<svg viewBox="0 0 24 24"><path d="M13.5 22v-8.2h2.8l.4-3.3h-3.2V8.4c0-.9.3-1.6 1.6-1.6h1.7V3.9c-.3 0-1.3-.1-2.5-.1-2.5 0-4.1 1.5-4.1 4.2v2.5H7.4v3.3h2.8V22h3.3Z"/></svg>',
      ig:'<svg viewBox="0 0 24 24"><path d="M12 7.3A4.7 4.7 0 1 0 12 16.7 4.7 4.7 0 0 0 12 7.3Zm0 7.7a3 3 0 1 1 0-6 3 3 0 0 1 0 6Zm5-7.9a1.1 1.1 0 1 0 0 2.2 1.1 1.1 0 0 0 0-2.2ZM12 3c-2.5 0-2.8 0-3.8.1-1 0-1.7.2-2.3.4a4.6 4.6 0 0 0-1.7 1.1A4.6 4.6 0 0 0 3.1 6.3c-.2.6-.4 1.3-.4 2.3C2.6 9.6 2.6 9.9 2.6 12s0 2.4.1 3.4c0 1 .2 1.7.4 2.3.2.6.6 1.2 1.1 1.7.5.5 1.1.9 1.7 1.1.6.2 1.3.4 2.3.4 1 0 1.3.1 3.8.1s2.8 0 3.8-.1c1 0 1.7-.2 2.3-.4a4.6 4.6 0 0 0 2.8-2.8c.2-.6.4-1.3.4-2.3 0-1 .1-1.3.1-3.4s0-2.4-.1-3.4c0-1-.2-1.7-.4-2.3a4.6 4.6 0 0 0-1.1-1.7 4.6 4.6 0 0 0-1.7-1.1c-.6-.2-1.3-.4-2.3-.4C14.8 3 14.5 3 12 3Zm0 1.6c2.4 0 2.7 0 3.7.1.9 0 1.4.2 1.7.3.4.2.7.4 1 .7.3.3.5.6.7 1 .1.3.3.8.3 1.7.1 1 .1 1.3.1 3.7s0 2.7-.1 3.7c0 .9-.2 1.4-.3 1.7-.2.4-.4.7-.7 1-.3.3-.6.5-1 .7-.3.1-.8.3-1.7.3-1 .1-1.3.1-3.7.1s-2.7 0-3.7-.1c-.9 0-1.4-.2-1.7-.3-.4-.2-.7-.4-1-.7-.3-.3-.5-.6-.7-1-.1-.3-.3-.8-.3-1.7-.1-1-.1-1.3-.1-3.7s0-2.7.1-3.7c0-.9.2-1.4.3-1.7.2-.4.4-.7.7-1 .3-.3.6-.5 1-.7.3-.1.8-.3 1.7-.3 1-.1 1.3-.1 3.7-.1Z"/></svg>',
      wa:'<svg viewBox="0 0 24 24"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm5.8 14.2c-.2.7-1.4 1.3-2 1.4-.5.1-1.2.1-1.9-.1-.4-.1-1-.3-1.7-.6-3-1.3-4.9-4.3-5.1-4.5-.1-.2-1.2-1.6-1.2-3s.8-2.1 1-2.4c.3-.3.6-.3.8-.3h.6c.2 0 .4 0 .6.5l.9 2.1c.1.2.1.4 0 .5l-.3.5-.4.5c-.1.2-.3.3-.1.6.2.3.8 1.3 1.7 2.1 1.2 1 2.1 1.4 2.4 1.5.3.1.4.1.6-.1l.8-1c.2-.3.4-.2.6-.1l2 .9c.3.1.5.2.6.3.1.2.1.8-.1 1.5Z"/></svg>',
      ph:'<svg viewBox="0 0 24 24"><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2Z"/></svg>',
      ml:'<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg>',
      pin:'<svg viewBox="0 0 24 24"><path d="M12 21s7-6.2 7-11.2A7 7 0 0 0 5 9.8C5 14.8 12 21 12 21Z"/><circle cx="12" cy="10" r="2.5"/></svg>',
      clk:'<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>'
    };
    var s=SITE.social;
    ft.className="hy-footer";ft.id="contact";
    ft.innerHTML=
    '<div class="hy-cta"><div class="hy-cta-in"><div><h3>Ready to find your next property?</h3><p>Talk to our team \u2014 we\u2019ll guide you from first viewing to final paperwork.</p></div>'+
    '<a class="hy-btn" href="'+SITE.phones[0].href+'">Call '+SITE.phones[0].label+' <span aria-hidden="true">\u2192</span></a></div></div>'+
    '<div class="hy-main">'+
      '<div class="hy-brand"><a class="hy-logo" href="index.html" aria-label="Homy Properties home">'+logo+'</a>'+
      '<p class="hy-about">Connecting people with the right homes and commercial spaces across Islamabad, Rawalpindi and Lahore \u2014 with honest advice at every step.</p>'+
      '<div class="hy-social"><a href="'+s.youtube+'" target="_blank" rel="noopener" aria-label="YouTube">'+I.yt+'</a><a href="'+s.facebook+'" target="_blank" rel="noopener" aria-label="Facebook">'+I.fb+'</a><a href="'+s.instagram+'" target="_blank" rel="noopener" aria-label="Instagram">'+I.ig+'</a><a href="'+s.whatsapp+'" target="_blank" rel="noopener" aria-label="WhatsApp ('+SITE.whatsappLabel+')">'+I.wa+'</a></div></div>'+
      '<div class="hy-col"><h4>Explore</h4><ul><li><a href="how-it-works.html">How It Works</a></li><li><a href="listings.html">All Listings</a></li><li><a href="projects.html">Projects</a></li><li><a href="about.html">About Us</a></li><li><a href="contact.html">Contact Us</a></li></ul></div>'+
      '<div class="hy-col"><h4>Properties</h4><ul><li><a href="listings.html?type=residential">Residential</a></li><li><a href="listings.html?type=commercial">Commercial</a></li><li><a href="listings.html?type=rentals">Rentals</a></li><li><a href="pasban-business-centre.html">Pasban Business Centre</a></li><li><a href="business-square.html">Business Square</a></li></ul></div>'+
      '<div class="hy-col hy-contact-col"><h4>Contact</h4><ul class="hy-contact">'+
        '<li>'+I.ph+'<span class="hy-lines">'+SITE.phones.slice(0,1).map(function(p){return '<a href="'+p.href+'">'+p.label+'</a>'}).join('')+'</span></li>'+
        '<li>'+I.ml+'<a href="mailto:'+SITE.email+'">'+SITE.email+'</a></li>'+
        '<li>'+I.pin+'<span>'+SITE.address+'</span></li>'+
        '<li>'+I.clk+'<span class="hy-lines">'+SITE.hours.map(function(h){return '<span>'+h+'</span>'}).join('')+'</span></li></ul></div>'+
    '</div>'+
    '<div class="hy-bottom"><div class="hy-bottom-in"><span>\u00A9 '+new Date().getFullYear()+' Homy Properties. All rights reserved.</span>'+
    '<nav aria-label="Legal"><a href="privacy-policy.html">Privacy Policy</a><a href="terms-of-service.html">Terms of Service</a><a class="hy-top" href="#" onclick="window.scrollTo({top:0,behavior:\'smooth\'});return false">Back to top \u2191</a></nav></div></div>';
  }
  /* ---------- reusable inner-page hero ----------
     Usage: <div id="pageHero" data-eyebrow="LISTINGS" data-heading="..." data-description="..."></div>
     or window.HomyHero.mount(element, {eyebrow, heading, description}). Sits directly under #siteHeader. */
  var esc=function(t){return String(t).replace(/[&<>"]/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]})};
  function mountHero(el,props){
    props=props||{};
    el.className="hy-hero";
    el.innerHTML='<div class="hy-hero__bg" aria-hidden="true"></div>'+
      '<div class="hy-hero__in"><div class="hy-hero__copy">'+
      '<span class="hy-hero__eyebrow">'+esc(props.eyebrow||"")+'</span>'+
      '<h1>'+esc(props.heading||"")+'</h1>'+
      '<p>'+esc(props.description||"")+'</p></div></div>';
    document.body.classList.add("has-hero");
  }
  window.HomyHero={mount:mountHero};
  var heroEl=document.getElementById("pageHero");
  if(heroEl)mountHero(heroEl,{eyebrow:heroEl.dataset.eyebrow,heading:heroEl.dataset.heading,description:heroEl.dataset.description});

  /* keep the hero tucked under the floating header: measure the header once and on resize */
  var hdr=document.getElementById("siteHeader");
  if(hdr&&heroEl){
    var measure=function(){document.documentElement.style.setProperty("--hdr-h",hdr.offsetHeight+"px")};
    measure();addEventListener("resize",measure);addEventListener("load",measure);
    if(document.fonts&&document.fonts.ready)document.fonts.ready.then(measure);
  }
})();
