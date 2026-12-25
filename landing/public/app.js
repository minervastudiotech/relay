(function () {
  var form = document.getElementById("waitlistForm");
  var msg = document.getElementById("formMsg");
  if (!form) return;
  form.addEventListener("submit", async function (e) {
    e.preventDefault();
    var email = document.getElementById("email").value.trim();
    var website = document.getElementById("website").value;
    msg.className = "form-msg";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
      msg.classList.add("err");
      msg.textContent = "Please enter a valid email.";
      return;
    }
    var btn = form.querySelector("button");
    btn.disabled = true;
    try {
      var res = await fetch("/api/waitlist", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: email, website: website })
      });
      var data = await res.json().catch(function () { return {}; });
      if (res.ok && data.ok) {
        msg.textContent = "You're on the list. Thanks.";
        form.reset();
      } else {
        msg.classList.add("err");
        msg.textContent = data.error || "Something went wrong. Please try again.";
      }
    } catch (_) {
      msg.classList.add("err");
      msg.textContent = "Network error. Please try again.";
    } finally {
      btn.disabled = false;
    }
  });
})();
