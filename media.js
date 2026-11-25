/* Property photos and videos.
   A listing can carry any number of photos and videos, added from the CRM (or by hand) in these fields:
     image:  "photo.jpg"                         the main photo (optional)
     media:  ["a.jpg", "b.jpg", "tour.mp4", "https://youtu.be/XXXXXXXXXXX"]   photos and videos, in order
   (images: [...] and videos: [...] work too.) Each entry is either a plain URL or {type, src, poster}.
   The type is worked out from the URL: .mp4/.webm/.mov = video, a YouTube link = YouTube, anything else = photo.
   HomyMedia.list(listing) -> [{type:"image"|"video"|"youtube", src, id, poster}]   HomyMedia.cover(listing) -> URL of the first photo */
(function(root){
  "use strict";
  function yt(u){var m=String(u).match(/(?:youtu\.be\/|youtube(?:-nocookie)?\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/))([\w-]{11})/);return m?m[1]:null}
  function norm(it){
    if(!it)return null;
    if(typeof it==="string")it={src:it};
    var src=it.src||it.url;if(!src)return null;
    var id=it.id||yt(src),type=it.type;
    if(!type)type=id?"youtube":/\.(mp4|webm|mov|m4v)([?#]|$)/i.test(src)?"video":"image";
    if(type==="youtube"&&!id)id=yt(src);
    if(type==="youtube"&&!id)return null;
    return {type:type,src:src,id:id||"",poster:it.poster||(type==="youtube"?"https://i.ytimg.com/vi/"+id+"/hqdefault.jpg":"")};
  }
  function list(l){
    var out=[],seen={};
    [].concat(l&&l.image?[l.image]:[],(l&&l.images)||[],(l&&l.media)||[],(l&&l.videos)||[]).forEach(function(it){
      var n=norm(it);if(n&&!seen[n.src]){seen[n.src]=1;out.push(n)}
    });
    return out;
  }
  function cover(l){
    var a=list(l),i;
    for(i=0;i<a.length;i++)if(a[i].type==="image")return a[i].src;
    for(i=0;i<a.length;i++)if(a[i].poster)return a[i].poster;
    return "";
  }
  root.HomyMedia={list:list,cover:cover};
})(window);
