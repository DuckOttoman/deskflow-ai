(() => {
  "use strict";
  const palettes = [
    ["mint","云谷绿",139,"#c3efbc","#326c42","M4 19c0-9 6-13 16-15 0 10-5 16-12 16m-4-1 9-9"],
    ["teal","松石青",171,"#91e3d5","#17695d","m12 3 8 5v8l-8 5-8-5V8z"],
    ["jade","青瓷",152,"#9ce8c2","#22684f","M5 15c3-7 11-7 14 0-3 5-11 5-14 0ZM12 5v5"],
    ["lime","新叶",86,"#d1ea8e","#516617","m5 18 7-12 7 12H5Zm7-5v5"],
    ["gold","琥珀",41,"#ffd183","#88510d","M12 3 5 9l2 9 5 3 5-3 2-9-7-6Z"],
    ["orange","落橘",25,"#ffc093","#9a4721","M12 21a7 7 0 1 1 7-7c0 4-3 7-7 7Zm0-14c0-3 2-4 5-4"],
    ["coral","珊瑚",10,"#ffb5a8","#9a4133","M12 21c-4-3-7-5-7-10a4 4 0 0 1 7-2 4 4 0 0 1 7 2c0 5-3 7-7 10Z"],
    ["rose","蔷薇",345,"#ffb8cf","#963456","M12 21v-7m0 0c-8 0-9-7-4-8 0-4 8-4 8 0 5 1 4 8-4 8Z"],
    ["magenta","莓果",322,"#f4b5e6","#903775","M12 7V3m0 4c-5-3-8 0-8 4 0 5 3 9 8 9s8-4 8-9c0-4-3-7-8-4Z"],
    ["plum","紫藤",280,"#e0bdff","#714199","M6 4c0 8 12 7 12 16M18 4c0 8-12 7-12 16"],
    ["lavender","暮紫",254,"#cebfff","#57459e","M12 3v18m-9-9h18M6 6l12 12M18 6 6 18"],
    ["indigo","静靛",230,"#b7c6ff","#3c519c","M19 16A8 8 0 0 1 8 5a8 8 0 1 0 11 11Z"],
    ["blue","海蓝",210,"#a7d5ff","#245f92","M3 10c3 0 4-2 7-2s4 2 7 2 3-1 4-2M3 15c3 0 4-2 7-2s4 2 7 2 3-1 4-2"],
    ["ice","冰川",191,"#a3e8f5","#236475","m12 3 7 8-7 10-7-10 7-8Zm-7 8h14"],
    ["slate","岩灰",218,"#c7d2e1","#535d70","m3 18 5-9 4 5 3-8 6 12H3Z"],
    ["sand","浅沙",48,"#e9dbab","#6e5a29","M4 16c5 0 6-6 11-6 3 0 4 2 5 3M4 20h16"]
  ];
  const key = "deskflow-theme-v1";
  const button = document.querySelector("#openThemes");
  const toggle = document.querySelector("#toggleMode");
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const sun = "M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19m0-14-1.5 1.5m-11 11L5 19m11-7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z";
  const moon = "M20 15a8.5 8.5 0 0 1-11-11 8.5 8.5 0 1 0 11 11Z";
  let modeTransition;
  const panel = document.createElement("section");
  panel.id = "themePanel";
  panel.setAttribute("aria-labelledby", "themeTitle");
  panel.inert = true;
  document.querySelector(".top-actions").append(panel);
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(key)) || {}; } catch {}
  let mode = saved.mode === "dark" ? "dark" : "light";
  let current = palettes.find(p => p[0] === saved.palette) || palettes.find(p => p[0] === "jade");
  const icon = path => '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="' + path + '"/></svg>';
  const swatch = p => p[mode === "light" ? 4 : 3];
  toggle.querySelector(".mode-symbol").innerHTML =
    '<span class="mode-sun">' + icon(sun) + '</span><span class="mode-moon">' + icon(moon) + '</span>';

  function apply() {
    const root = document.documentElement;
    root.dataset.mode = mode;
    root.dataset.palette = current[0];
    root.style.setProperty("--hue", current[2]);
    root.style.setProperty("--mint", swatch(current));
    root.style.setProperty("--focus", swatch(current));
    button.querySelector(".theme-current-icon").innerHTML = icon(current[5]);
    button.title = current[1] + " · " + (mode === "light" ? "浅色" : "深色");
    const nextLabel = mode === "dark" ? "切换浅色模式" : "切换深色模式";
    toggle.setAttribute("aria-label", nextLabel);
    toggle.title = nextLabel;

    document.querySelector("deskflow-appearance")?.sync();
    try { localStorage.setItem(key, JSON.stringify({mode, palette: current[0]})); } catch {}
  }

  function preview(p){
    return `<span class="window-sample" aria-hidden="true" style="--sample:${swatch(p)};--tone:${p[2]}"><i></i><b></b><em></em></span>`;
  }
  function render() {
    panel.innerHTML = '<div class="theme-heading"><div><h2 id="themeTitle">外观主题</h2></div><button class="theme-close" type="button" aria-label="关闭主题选择器">✕</button></div>'
      + '<div class="theme-grid" role="group" aria-label="主题色">'
      + palettes.map(p => '<button class="theme-choice" type="button" data-palette="' + p[0] + '" aria-pressed="' + (p === current) + '" style="--swatch:' + swatch(p) + '">' + preview(p) + '<strong>' + p[1] + '</strong><span class="theme-swatch" aria-hidden="true"></span></button>').join("") + '</div>';
  }

  const isOpen = () => button.getAttribute("aria-expanded") === "true";

  function closeDropdown(restoreFocus = false) {
    panel.inert = true;
    panel.classList.remove("is-open");
    button.setAttribute("aria-expanded", "false");
    if (restoreFocus) button.focus();
  }

  button.addEventListener("click", () => {
    if (isOpen()) {
      closeDropdown(true);
      return;
    }
    if (!panel.firstElementChild) render();
    panel.inert = false;
    panel.classList.add("is-open");
    button.setAttribute("aria-expanded", "true");
    panel.querySelector('[data-palette="' + current[0] + '"]').focus({preventScroll:true});
  });

  document.addEventListener("click", event => {
    if (isOpen() && !event.composedPath().includes(panel) && !event.composedPath().includes(button)) closeDropdown();
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && isOpen()) {
      event.preventDefault();
      closeDropdown(true);
    }
  });
  panel.addEventListener("click", event => {
    const target = event.target.closest("button");
    if (!target) return;
    if (target.classList.contains("theme-close")) { closeDropdown(true); return; }
    if (!target.dataset.palette) return;
    current = palettes.find(p => p[0] === target.dataset.palette);
    const selector = '[data-palette="' + current[0] + '"]';
    apply();
    const scroll = panel.scrollTop;
    render();
    panel.scrollTop = scroll;
    panel.querySelector(selector).focus({preventScroll:true});
  });
  function createBurst(x, y, radius) {
    const layer = document.createElement("div");
    layer.className = "theme-burst";
    layer.setAttribute("aria-hidden", "true");
    layer.style.setProperty("--burst-x", x + "px");
    layer.style.setProperty("--burst-y", y + "px");
    layer.style.setProperty("--burst-diameter", radius * 2 + "px");
    layer.innerHTML = '<i class="theme-wave"></i><i class="theme-wave wave-echo"></i>';
    for (let i = 0; i < 15; i++) {
      const ray = document.createElement("i");
      ray.className = i % 3 ? "theme-spark" : "theme-ray";
      ray.style.setProperty("--angle", (i * 137.508) + "deg");
      ray.style.setProperty("--reach", (53 + (i * 29) % 114) + "px");
      ray.style.setProperty("--delay", (i % 4) * 22 + "ms");
      ray.style.setProperty("--particle-size", (2 + i % 4) + "px");
      layer.append(ray);
    }
    document.body.append(layer);
    return layer;
  }

  function switchMode(origin=toggle) {
    if (modeTransition) return;
    const root = document.documentElement;
    const next = mode === "dark" ? "light" : "dark";
    const update = () => {
      mode = next;
      apply();
      if (panel.firstElementChild) render();
    };
    if (reduceMotion.matches) {
      update();
      return;
    }

    const rect = origin.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const radius = Math.ceil(Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y)));
    root.style.setProperty("--reveal-x", x + "px");
    root.style.setProperty("--reveal-y", y + "px");
    root.style.setProperty("--reveal-radius", radius + "px");
    root.style.setProperty("--reveal-brightness", next === "light" ? "1.24" : ".73");
    toggle.animate([{scale:"1"},{scale:".82",offset:.27},{scale:"1.06",offset:.68},{scale:"1"}],
      {duration:470,easing:"cubic-bezier(.2,.72,.24,1)"});

    const burst = createBurst(x, y, radius);
    if (typeof document.startViewTransition !== "function") {
      update();
      setTimeout(() => burst.remove(), 950);
      return;
    }

    root.classList.add("theme-reveal");
    const transition = document.startViewTransition(update);
    modeTransition = transition;
    transition.ready.catch(() => {});
    transition.finished.catch(() => {}).finally(() => {
      modeTransition = undefined;
      root.classList.remove("theme-reveal");
      burst.remove();
    });
  }

  toggle.addEventListener("click", () => switchMode());
  class Appearance extends HTMLElement {
    connectedCallback(){
      this.innerHTML=`<div class="mode-previews">${[["light","浅色"],["dark","深色"]].map(([id,label])=>`
        <button data-look="${id}"><span class="mini-window" aria-hidden="true"><i></i><b></b><em></em></span>
          <strong>${label}</strong><span class="look-radio"></span></button>`).join("")}</div>
        <h3>主题色</h3><div class="palette-options">${palettes.map(p=>`
          <button data-color="${p[0]}">${preview(p)}${p[1]}</button>`).join("")}</div>`;
      this.sync();
      this.onclick=event=>{
        const choice=event.target.closest("button");
        if(!choice || choice.getAttribute("aria-pressed")==="true")return;
        if(choice.dataset.look){switchMode(choice);return}
        current=palettes.find(p=>p[0]===choice.dataset.color);
        apply();
        render();
      };
    }
    sync(){
      this.querySelectorAll("[data-look]").forEach(item=>item.setAttribute("aria-pressed",String(item.dataset.look===mode)));
      this.querySelectorAll("[data-color]").forEach((item,index)=>{
        item.setAttribute("aria-pressed",String(palettes[index]===current));
        item.querySelector(".window-sample").style.setProperty("--sample",swatch(palettes[index]));
      });
    }
  }
  customElements.define("deskflow-appearance",Appearance);
  apply();
})();
