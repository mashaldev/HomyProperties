/* Homy send: ONE place to send a message by EMAIL (EmailJS) and by WHATSAPP.
   Used by: contact.html, assets/js/booking.js (viewing booking), business-square-floor-plan.html (reserve a unit).

   SET UP (once):
   1. Go to emailjs.com, make a free account, add an Email Service (for example Gmail) and ONE Email Template.
   2. Paste the three values into CONFIG below (serviceId, templateId, publicKey).
   3. In the template use these variables: {{from_name}} {{phone}} {{from_email}} {{topic}} {{message}} {{page}}
      Set the template "To Email" to your team email and "Reply To" to {{from_email}}.
   Until the three values are filled in, nothing is sent by email (WhatsApp still works). */
(function(){
  "use strict";
  var CONFIG={
    serviceId:"",
    templateId:"",
    publicKey:"",
    whatsapp:"923181118989",            /* team WhatsApp number, digits only, with country code */
    teamEmail:"marketinghomy@gmail.com"  /* only used when EmailJS is not set up yet (mailto fallback) */
  };

  function ready(){return !!(CONFIG.serviceId&&CONFIG.templateId&&CONFIG.publicKey)}

  /* email({name, phone, email, topic, message}) -> Promise. Rejects if EmailJS is not set up or the send fails. */
  function email(p){
    if(!ready()) return Promise.reject(new Error("not-configured"));
    return fetch("https://api.emailjs.com/api/v1.0/email/send",{
      method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({service_id:CONFIG.serviceId,template_id:CONFIG.templateId,user_id:CONFIG.publicKey,
        template_params:{from_name:p.name||"",phone:p.phone||"",from_email:p.email||"Not provided",topic:p.topic||"",message:p.message||"",page:location.href}})
    }).then(function(r){if(!r.ok)throw new Error("HTTP "+r.status);return true});
  }

  /* mailto link, used only when EmailJS is not set up */
  function mailtoUrl(subject,text){
    return "mailto:"+CONFIG.teamEmail+"?subject="+encodeURIComponent(subject)+"&body="+encodeURIComponent(text);
  }

  /* whatsappUrl(text) -> link that opens WhatsApp with the message already typed */
  function whatsappUrl(text){return "https://wa.me/"+CONFIG.whatsapp+"?text="+encodeURIComponent(text)}

  /* whatsapp(text) opens WhatsApp in a new tab */
  function whatsapp(text){window.open(whatsappUrl(text),"_blank","noopener")}

  /* both({name, phone, email, topic, message}, whatsappText) sends the email quietly in the background
     and opens WhatsApp. Returns the email Promise (it never rejects, so callers do not need a catch). */
  function both(p,waText){
    var sent=email(p).then(function(){return true},function(){return false});
    whatsapp(waText||p.message||"");
    return sent;
  }

  window.HomySend={config:CONFIG,emailReady:ready,email:email,mailtoUrl:mailtoUrl,whatsappUrl:whatsappUrl,whatsapp:whatsapp,both:both};
})();
