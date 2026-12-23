/* Single source for the main menu. Used by assets/js/site.js (inner pages) and index.html (home page).
   Change the links here once and every page follows. */
window.HOMY_NAV=(function(){
  var HOMY_PAGES={"index.html":"/","about.html":"/website-pages/about.html","contact.html":"/website-pages/contact.html","faq.html":"/website-pages/faq.html","how-it-works.html":"/website-pages/how-it-works.html","privacy-policy.html":"/website-pages/privacy-policy.html","sell.html":"/website-pages/sell.html","terms-of-service.html":"/website-pages/terms-of-service.html","listings.html":"/properties/listings.html","properties.html":"/properties/properties.html","property.html":"/properties/property.html","projects.html":"/properties/projects.html","business-square.html":"/properties/business-square/business-square.html","business-square-floor-plan.html":"/properties/business-square/business-square-floor-plan.html","pasban-business-centre.html":"/properties/pasban/pasban-business-centre.html","pasban-lower-ground-floor-plan.html":"/properties/pasban/pasban-lower-ground-floor-plan.html","pasban-fourth-fifth-floor-plan.html":"/properties/pasban/pasban-fourth-fifth-floor-plan.html"};
function homyAbs(u){if(!u||/^(https?:|\/\/|mailto:|tel:|#|\/)/.test(u))return u;var m=u.match(/^([^?#]*)(.*)$/);var p=HOMY_PAGES[m[1]];if(p)return p+m[2];return /^assets\//.test(u)?"/"+u:u}
  var PROPS=[["listings.html","All Listings"],["pasban-business-centre.html","Pasban Business Centre"],["business-square.html","Business Square"]];
  var LINKS=[
    ["index.html","Home"],
    ["how-it-works.html","How It Works"],
    ["about.html","About Us"],
    ["properties.html","Properties",PROPS],
    ["sell.html","Sell Your Property"],
    ["faq.html","FAQs"],
    ["contact.html","Contact Us"]
  ];
  /* pages that belong under "Properties" (the parent stays highlighted on all of them) */
  var GROUP=["properties.html","listings.html","property.html"].concat(PROPS.map(function(p){return p[0]}));
  var CUR=' aria-current="page"';
  var CHEV='<svg class="sp-chev" viewBox="0 0 12 8" aria-hidden="true"><path d="m1 1.5 5 5 5-5"/></svg>';
  function here(){return (location.pathname.split("/").pop()||"index.html").toLowerCase()}
  function on(l,path){return l[2]?GROUP.indexOf(path)>-1:path===l[0]}
  function desktop(path){
    path=path||here();
    return LINKS.map(function(l){
      if(!l[2])return '<li><a href="'+homyAbs(l[0])+'"'+(on(l,path)?CUR:'')+'>'+l[1]+'</a></li>';
      var sub=l[2].map(function(c){return '<a href="'+homyAbs(c[0])+'"'+(path===c[0]?CUR:'')+'>'+c[1]+'</a>'}).join("");
      return '<li class="sp-dd"><a href="'+homyAbs(l[0])+'"'+(on(l,path)?CUR:'')+' aria-haspopup="true">'+l[1]+CHEV+'</a><div class="sp-dd-menu">'+sub+'</div></li>';
    }).join("");
  }
  function mobile(path){
    path=path||here();
    return LINKS.map(function(l){
      var a='<a href="'+homyAbs(l[0])+'"'+(on(l,path)?CUR:'')+'>'+l[1]+'</a>';
      if(l[2])a+=l[2].map(function(c){return '<a class="sub" href="'+homyAbs(c[0])+'"'+(path===c[0]?CUR:'')+'>'+c[1]+'</a>'}).join("");
      return a;
    }).join("");
  }
  return {url:homyAbs,links:LINKS,props:PROPS,desktop:desktop,mobile:mobile};
})();
