/* Live unit status from the Homy POS (Business Square and Pasban).
   If the POS cannot be reached, the pages keep the built-in values. */
(function(){
  var URL_='https://xssepqcdozkotbopqzxn.supabase.co/rest/v1/public_unit_status?select=id,status',KEY='sb_publishable_Wcl0vGc5xuzFX5lGRzhXDg_gctPF2jS',last='';
  window.homyUnits=function(apply){
    function load(){
      fetch(URL_,{headers:{apikey:KEY},cache:'no-store'}).then(function(r){if(!r.ok)throw 0;return r.json()}).then(function(rows){
        var s=JSON.stringify(rows);if(!rows.length||s===last)return;last=s;
        var m={};rows.forEach(function(x){m[x.id]=x.status});apply(m);
      }).catch(function(){});
    }
    load();
    document.addEventListener('visibilitychange',function(){if(!document.hidden)load()});
    setInterval(function(){if(!document.hidden)load()},60000);
  };
})();
