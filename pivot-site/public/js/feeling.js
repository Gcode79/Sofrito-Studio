/* ============================================================
   FEELING STANDARD — behavior layer for sofritostudio.com (mock-up)
   Destinations find the user: the apply form comes to the click.
   Reduced motion: if the visitor prefers it, this whole layer
   stays off (CSS forces final states) — Part 7, both layers.
   ============================================================ */
(function(){
  "use strict";
  var reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var finePointer = window.matchMedia("(pointer: fine)").matches;

  /* ---------- scroll-conducted reveals (IO fallback path) ---------- */
  var revealEls = [];
  document.querySelectorAll("section:not(#hero), footer").forEach(function(sec){
    Array.prototype.forEach.call(sec.children, function(child, i){
      child.classList.add("fs-reveal");
      child.style.transitionDelay = Math.min(i, 4) * 100 + "ms";
      revealEls.push(child);
    });
  });
  var supportsView = window.CSS && CSS.supports && CSS.supports("animation-timeline: view()");
  if (!supportsView && "IntersectionObserver" in window && !reduced){
    var io = new IntersectionObserver(function(entries){
      entries.forEach(function(e){
        if (e.isIntersecting){ e.target.classList.add("fs-in"); io.unobserve(e.target); }
      });
    }, { threshold: 0.12 });
    revealEls.forEach(function(el){ io.observe(el); });
  } else {
    /* scroll-timeline path (or reduced motion): .fs-in is harmless there;
       CSS animation drives the reveal where supported. */
    revealEls.forEach(function(el){ el.classList.add("fs-in"); });
  }

  /* ---------- demos portfolio reveals (Option B; Design spec §11.2) ----------
     Header block as one unit, then each .pf-row; grid stagger is 80ms x
     DOM index on the IO fallback path; on the scroll-timeline path each
     element's own view() entry conducts it. The stock loop above also
     marks div.pf itself fs-reveal; the section's CSS suppresses the
     wrapper so only these targets animate. No-op if #demos is absent. */
  var pfTargets = [];
  var pfHead = document.querySelector("#demos .pf-head");
  if (pfHead) pfTargets.push({ el: pfHead, delay: 0 });
  document.querySelectorAll("#demos .pf-row").forEach(function(row, i){
    pfTargets.push({ el: row, delay: i * 80 });
  });
  pfTargets.forEach(function(t){ t.el.classList.add("fs-reveal"); });
  if (!supportsView && "IntersectionObserver" in window && !reduced){
    var pfIo = new IntersectionObserver(function(entries){
      entries.forEach(function(e){
        if (e.isIntersecting){ e.target.classList.add("fs-in"); pfIo.unobserve(e.target); }
      });
    }, { threshold: 0.12 });
    pfTargets.forEach(function(t){
      t.el.style.transitionDelay = t.delay + "ms";
      pfIo.observe(t.el);
    });
  } else {
    pfTargets.forEach(function(t){ t.el.classList.add("fs-in"); });
  }

  if (reduced) {
    /* JS layer off: no entrance, no demo, no parallax, no magnetic.
       The pop-out card still works (it is a destination, not decoration),
       it simply appears without motion via the CSS reduced-motion rules. */
  } else {

    /* ---------- hero entrance choreography (Part 7 values) ---------- */
    var hero = document.getElementById("hero");
    if (hero){
      var pill = hero.querySelector(".inline-flex");
      var h1 = hero.querySelector("h1");
      var sub = hero.querySelector("p.text-xl");
      var cta = hero.querySelector('a[href="#apply"]');
      var micro = cta ? cta.parentElement.querySelectorAll("p") : [];
      var facts = hero.querySelector(".hero-facts");
      var frame = hero.querySelector(":scope > div:last-child");
      function stage(el, cls, delay){
        if (!el) return;
        el.classList.add("fs-enter");
        el.style.animationDelay = delay + "ms";
        requestAnimationFrame(function(){ requestAnimationFrame(function(){ el.classList.add(cls); }); });
      }
      stage(pill, "go-fade", 60);
      stage(h1, "go-blur", 140);
      stage(sub, "go-rise", 420);
      stage(cta, "go-rise", 1100);
      if (micro && micro[0]) stage(micro[0], "go-fade", 1250);
      stage(facts, "go-rise", 1350);
      if (frame){
        frame.classList.add("fs-photo-frame");
        stage(frame, "go-fade", 1500);
        var img = frame.querySelector("img");
        if (img){
          img.classList.add("fs-breathe");
          /* pointer depth settle — transform only, lerped */
          if (finePointer){
            var tx = 0, ty = 0, cx = 0, cy = 0, raf = null;
            function loop(){
              cx += (tx - cx) * 0.12; cy += (ty - cy) * 0.12;
              img.style.translate = cx.toFixed(2) + "px " + cy.toFixed(2) + "px";
              if (Math.abs(tx - cx) > 0.05 || Math.abs(ty - cy) > 0.05){ raf = requestAnimationFrame(loop); }
              else { raf = null; }
            }
            frame.addEventListener("pointermove", function(ev){
              var r = frame.getBoundingClientRect();
              tx = ((ev.clientX - r.left) / r.width - 0.5) * 12;
              ty = ((ev.clientY - r.top) / r.height - 0.5) * 8;
              if (!raf) raf = requestAnimationFrame(loop);
            });
            frame.addEventListener("pointerleave", function(){
              tx = 0; ty = 0; if (!raf) raf = requestAnimationFrame(loop);
            });
          }
          /* self-demonstration on idle (>1.2s without input) */
          var idleTimer = null, demonstrated = false;
          function armIdle(){
            if (demonstrated) return;
            clearTimeout(idleTimer);
            idleTimer = setTimeout(function(){
              demonstrated = true;
              img.classList.add("fs-demo-drift");
              if (cta) cta.classList.add("fs-cta-pulse");
              setTimeout(function(){ img.classList.remove("fs-demo-drift"); }, 4400);
            }, 1200);
          }
          ["pointermove","pointerdown","keydown","scroll","touchstart"].forEach(function(evt){
            window.addEventListener(evt, function(){
              demonstrated = true; clearTimeout(idleTimer);
              img.classList.remove("fs-demo-drift");
            }, { passive: true });
          });
          armIdle();
        }
      }
    }

    /* ---------- magnetic wordmark (sparing, Part 7 values) ---------- */
    if (finePointer){
      var brand = document.querySelector('nav a[href="/"]');
      if (brand){
        var bx = 0, by = 0, gx = 0, gy = 0, bRaf = null;
        brand.style.transition = "transform .1s linear";
        function bLoop(){
          bx += (gx - bx) * 0.12; by += (gy - by) * 0.12;
          brand.style.transform = "translate(" + bx.toFixed(2) + "px," + by.toFixed(2) + "px)";
          if (Math.abs(gx - bx) > 0.05 || Math.abs(gy - by) > 0.05){ bRaf = requestAnimationFrame(bLoop); }
          else { bRaf = null; }
        }
        window.addEventListener("pointermove", function(ev){
          var r = brand.getBoundingClientRect();
          var cxp = r.left + r.width / 2, cyp = r.top + r.height / 2;
          var dx = ev.clientX - cxp, dy = ev.clientY - cyp;
          var dist = Math.hypot(dx, dy);
          if (dist < 140){
            var pull = Math.min(18, (1 - dist / 140) * 18);
            gx = dist > 0 ? dx / dist * pull : 0;
            gy = dist > 0 ? dy / dist * pull : 0;
          } else { gx = 0; gy = 0; }
          if (!bRaf) bRaf = requestAnimationFrame(bLoop);
        }, { passive: true });
      }
    }
  }

  /* ---------- nav: conducted arrival, no jump-cuts ---------- */
  ["offer", "demos", "faq"].forEach(function(id){
    document.querySelectorAll('a[href="#' + id + '"]').forEach(function(link){
      link.addEventListener("click", function(ev){
        var target = document.getElementById(id);
        if (!target) return;
        ev.preventDefault();
        target.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
        history.replaceState(null, "", "#" + id);
      });
    });
  });

  /* ---------- the pop-out apply card (destinations law) ---------- */
  var formContainer = document.getElementById("form-container");
  var applySection = document.getElementById("apply");
  if (formContainer && applySection){
    var home = document.createComment("fs-form-home");
    formContainer.parentElement.insertBefore(home, formContainer);

    var scrim = document.createElement("div");
    scrim.className = "fs-scrim";
    scrim.setAttribute("aria-hidden", "true");
    var card = document.createElement("div");
    card.className = "fs-card";
    card.inert = true;
    card.setAttribute("aria-hidden", "true");
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-modal", "true");
    card.setAttribute("aria-label", "Apply for a founding spot");
    card.innerHTML =
      '<div class="fs-card-head"><div>' +
      '<div class="fs-card-kicker">Founding Client Round</div>' +
      '<div class="fs-card-title">Claim one of 10 founding spots.</div>' +
      '<div class="fs-card-sub">No charge to apply. We read every application personally and reply within two business days.</div>' +
      '</div><button type="button" class="fs-close" aria-label="Close application form">&times;</button></div>' +
      '<div class="fs-card-body"></div>';
    document.body.appendChild(scrim);
    document.body.appendChild(card);
    var bodySlot = card.querySelector(".fs-card-body");
    var closeBtn = card.querySelector(".fs-close");
    var lastInvoker = null, isOpen = false, background = [];

    function openCard(invoker){
      if (isOpen) return;
      isOpen = true;
      card.inert = false;
      card.removeAttribute("aria-hidden");
      lastInvoker = invoker || null;
      bodySlot.appendChild(formContainer);
      scrim.classList.add("open");
      card.classList.add("open");
      document.body.classList.add("fs-locked");
      background = Array.from(document.body.children).filter(function(el){
        return el !== card && el !== scrim && !el.inert && !el.matches("script, style, link");
      });
      background.forEach(function(el){ el.inert = true; });
      closeBtn.focus({ preventScroll: true });
    }
    function closeCard(){
      if (!isOpen) return;
      isOpen = false;
      background.forEach(function(el){ el.inert = false; });
      background = [];
      scrim.classList.remove("open");
      card.classList.remove("open");
      document.body.classList.remove("fs-locked");
      home.parentElement.insertBefore(formContainer, home);
      if (lastInvoker && lastInvoker.focus) lastInvoker.focus({ preventScroll: true });
      card.inert = true;
      card.setAttribute("aria-hidden", "true");
    }
    /* G1 — the escape hatch, all three doors */
    scrim.addEventListener("click", closeCard);
    closeBtn.addEventListener("click", closeCard);
    document.addEventListener("keydown", function(ev){
      if (ev.key === "Escape") closeCard();
    });
    /* focus stays inside while the card is open */
    card.addEventListener("keydown", function(ev){
      if (!isOpen || ev.key !== "Tab") return;
      var f = Array.from(card.querySelectorAll("button, input, select, textarea, a[href]")).filter(function(el){
        return !el.matches(":disabled") && el.tabIndex >= 0 && el.getClientRects().length > 0 && getComputedStyle(el).visibility === "visible";
      });
      if (!f.length) return;
      var firstEl = f[0], lastEl = f[f.length - 1];
      if (ev.shiftKey && document.activeElement === firstEl){ ev.preventDefault(); lastEl.focus(); }
      else if (!ev.shiftKey && document.activeElement === lastEl){ ev.preventDefault(); firstEl.focus(); }
    });

    document.querySelectorAll('a[href="#apply"]').forEach(function(link){
      link.addEventListener("click", function(ev){
        ev.preventDefault();
        openCard(link);
      });
    });

  }
})();
