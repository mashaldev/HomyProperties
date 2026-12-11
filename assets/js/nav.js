/* Single source for the main menu. Used by assets/js/site.js (inner pages) and index.html (home page).
   Change the links here once and every page follows. */
window.HOMY_NAV=(function(){
  var PROPS=[["listings.html","All Listings"],["pasban-business-centre.html","Pasban Business Centre"],["business-square.html","Business Square"]];
  var LINKS=[
    ["index.html","Home"],
    ["how-it-works.html","How It Works"],
    ["properties.html","Properties",PROPS],
    ["sell.html","Sell Your Property"],
    ["faq.html","FAQs"],
    ["about.html","About Us"],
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
      if(!l[2])return '<li><a href="'+l[0]+'"'+(on(l,path)?CUR:'')+'>'+l[1]+'</a></li>';
      var sub=l[2].map(function(c){return '<a href="'+c[0]+'"'+(path===c[0]?CUR:'')+'>'+c[1]+'</a>'}).join("");
      return '<li class="sp-dd"><a href="'+l[0]+'"'+(on(l,path)?CUR:'')+' aria-haspopup="true">'+l[1]+CHEV+'</a><div class="sp-dd-menu">'+sub+'</div></li>';
    }).join("");
  }
  function mobile(path){
    path=path||here();
    return LINKS.map(function(l){
      var a='<a href="'+l[0]+'"'+(on(l,path)?CUR:'')+'>'+l[1]+'</a>';
      if(l[2])a+=l[2].map(function(c){return '<a class="sub" href="'+c[0]+'"'+(path===c[0]?CUR:'')+'>'+c[1]+'</a>'}).join("");
      return a;
    }).join("");
  }
  return {links:LINKS,props:PROPS,desktop:desktop,mobile:mobile};
})();
