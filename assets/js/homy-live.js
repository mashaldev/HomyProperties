/* Live projects and units from the Homy POS (Supabase).
   Reads ONLY the public, read-only views (public_projects, public_floors, public_units) and calls reserve_unit.
   Those views hold no hold, client, agent or staff data. Same publishable key as unit-status.js. */
(function(){
  var BASE='https://xssepqcdozkotbopqzxn.supabase.co',KEY='sb_publishable_Wcl0vGc5xuzFX5lGRzhXDg_gctPF2jS';
  function get(path){
    return fetch(BASE+'/rest/v1/'+path,{headers:{apikey:KEY},cache:'no-store'}).then(function(r){
      if(!r.ok)throw new Error('HTTP '+r.status);return r.json();
    });
  }
  function rpc(name,args){
    return fetch(BASE+'/rest/v1/rpc/'+name,{method:'POST',headers:{apikey:KEY,'Content-Type':'application/json'},body:JSON.stringify(args)})
      .then(function(r){return r.json().catch(function(){return null}).then(function(j){return{ok:r.ok,data:j}})});
  }
  function esc(t){return String(t==null?'':t).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
  /* only https pictures are ever put on a page */
  function url(u){u=String(u||'');return /^https:\/\//i.test(u)?u:''}
  function imgs(list){return(Array.isArray(list)?list:[]).map(function(x){return url(x&&x.url||x)}).filter(Boolean)}
  function tidy(x){return String(+x.toFixed(2))}
  function money(n){
    if(n==null||n==='')return '';n=+n;if(!isFinite(n))return '';
    if(n>=1e7)return 'PKR '+tidy(n/1e7)+' crore';
    if(n>=1e5)return 'PKR '+tidy(n/1e5)+' lac';
    return 'PKR '+Math.round(n).toLocaleString('en-US');
  }
  function full(n){return n==null||n===''||!isFinite(+n)?'':'PKR '+Math.round(+n).toLocaleString('en-US')}
  function natural(a,b){return String(a).localeCompare(String(b),undefined,{numeric:true,sensitivity:'base'})}
  var LABEL={available:'Available',reserved:'Reserved',sold:'Sold'};
  window.HomyLive={get:get,rpc:rpc,esc:esc,url:url,imgs:imgs,money:money,full:full,natural:natural,label:LABEL};
})();
