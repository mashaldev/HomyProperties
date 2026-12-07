/* FAQ accordion: questions start closed; opening one slides it open and slides any other open answer in the same topic shut.
   Without JS the native <details> behaviour is kept; with reduced motion the answers open instantly but still one at a time. */
(function(){
  var calm=matchMedia("(prefers-reduced-motion: reduce)").matches;
  var canAnim=!calm&&!!Element.prototype.animate;
  var EASE="cubic-bezier(.2,.7,.2,1)",MS=380;
  [].slice.call(document.querySelectorAll(".faq")).forEach(function(group){
    var items=[].slice.call(group.querySelectorAll("details"));
    items.forEach(function(d){
      var sum=d.querySelector("summary"),ans=d.querySelector(".ans"),boxAnim=null,ansAnim=null,wantOpen=d.open;
      function finish(open){
        d.open=open;d.classList.remove("closing");
        if(boxAnim){boxAnim.cancel();boxAnim=null}
        if(ansAnim){ansAnim.cancel();ansAnim=null}
        d.style.overflow="";
      }
      function play(from,to,open){
        if(boxAnim)boxAnim.cancel();
        if(ansAnim)ansAnim.cancel();
        d.style.overflow="hidden";
        boxAnim=d.animate({height:[from+"px",to+"px"]},{duration:MS,easing:EASE,fill:"forwards"});
        ansAnim=ans.animate(open?[{opacity:0,transform:"translateY(-8px)"},{opacity:1,transform:"none"}]
                                :[{opacity:1,transform:"none"},{opacity:0,transform:"translateY(-8px)"}],
                            {duration:MS,easing:EASE,fill:"forwards"});
        boxAnim.onfinish=function(){finish(open)};
      }
      function setOpen(open){
        if(open===wantOpen)return;
        wantOpen=open;
        if(!canAnim){d.open=open;return}
        var from=d.offsetHeight,border=d.offsetHeight-d.clientHeight;
        d.classList.toggle("closing",!open);
        if(open){d.open=true;play(from,sum.offsetHeight+ans.offsetHeight+border,true)}
        else play(from,sum.offsetHeight+border,false);
      }
      d._faq={isOpen:function(){return wantOpen},setOpen:setOpen};
      sum.addEventListener("click",function(e){
        e.preventDefault();
        var open=!wantOpen;
        if(open)items.forEach(function(o){if(o!==d&&o._faq.isOpen())o._faq.setOpen(false)});
        setOpen(open);
      });
    });
  });
})();
