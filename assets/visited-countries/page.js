// Map views, country names and highlighting. Without this script the map and timeline still show.
(() => {
  const atlas = document.querySelector(".atlas");
  if (!atlas) return;
  const caption = document.getElementById("map-caption");
  const hint = caption.innerHTML;
  const views = document.querySelector(".plate-views");
  const lands = atlas.querySelector(".lands");
  const small = matchMedia("(max-width: 760px)");
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  let box = atlas.getAttribute("viewBox").split(" ").map(Number);
  let selected = null;
  let frame;

  const setBox = (b) => {
    box = b;
    atlas.setAttribute("viewBox", b.map((n) => n.toFixed(1)).join(" "));
  };
  // Phones show no stamps on the map, so this view can be tighter there.
  const boxOf = (b) => ((small.matches && b.dataset.small) || b.dataset.view).split(" ").map(Number);
  const show = (name) => {
    const button = views.querySelector(`[data-name="${name}"]`);
    views.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", b === button));
    atlas.dataset.show = name;
    const from = box;
    const to = boxOf(button);
    cancelAnimationFrame(frame);
    if (still.matches) return setBox(to);
    const start = performance.now();
    const step = (now) => {
      const t = Math.min(1, Math.max(0, (now - start) / 500));
      const e = 1 - (1 - t) ** 3;
      setBox(from.map((v, i) => v + (to[i] - v) * e));
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  };

  const stopsOf = (code) => [...document.querySelectorAll(`.album li[data-code="${code}"]`)];
  const describe = (code, name) => {
    const stops = stopsOf(code);
    const strong = document.createElement("strong");
    strong.textContent = stops.length ? stops[0].dataset.country : name;
    caption.replaceChildren(strong);
    if (!stops.length) return caption.append(" · not yet");
    stops.forEach((li) => {
      const a = document.createElement("a");
      a.href = "#" + li.id;
      a.textContent = [li.dataset.place, li.dataset.year || "before 2024"].filter(Boolean).join(", ");
      caption.append(" · ", a);
    });
  };
  const select = (code) => {
    selected = code;
    document.querySelectorAll(".travels .on").forEach((el) => el.classList.remove("on"));
    if (!code) return void (caption.innerHTML = hint);
    const land = document.getElementById("c-" + code);
    if (land) {
      land.classList.add("on");
      lands.append(land); // draw its outline above the neighbours
    }
    document.querySelectorAll(`.stamps a[data-code="${code}"], .album li[data-code="${code}"]`).forEach((el) => el.classList.add("on"));
    describe(code, land?.dataset.name);
  };

  const landAt = (e) => e.target.closest?.('path[id^="c-"]');
  const restore = () => (selected ? describe(selected, document.getElementById("c-" + selected)?.dataset.name) : (caption.innerHTML = hint));
  atlas.addEventListener("pointerover", (e) => {
    if (e.pointerType !== "mouse") return;
    const land = landAt(e);
    const stamp = e.target.closest?.(".stamps a");
    if (land) describe(land.id.slice(2), land.dataset.name);
    else if (stamp) describe(stamp.dataset.code);
    else restore();
  });
  atlas.addEventListener("pointerleave", restore);
  atlas.addEventListener("click", (e) => {
    const stamp = e.target.closest(".stamps a");
    if (stamp) return select(stamp.dataset.code);
    const land = landAt(e);
    select(land && land.id.slice(2) !== selected ? land.id.slice(2) : null);
  });
  document.addEventListener("keydown", (e) => e.key === "Escape" && selected && select(null));

  document.querySelectorAll(".stop-map").forEach((a) =>
    a.addEventListener("click", () => {
      show("places");
      select(a.dataset.code);
    })
  );
  views.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (b) show(b.dataset.name);
  });

  views.hidden = false;
  const refit = () => setBox(boxOf(views.querySelector('[aria-pressed="true"]')));
  refit();
  small.addEventListener("change", refit);
})();
