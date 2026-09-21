export {}; // module scope

const api = window.api;

const params = new URLSearchParams(location.search);
const passive = params.get("passive") === "1";

const selection = document.getElementById("selection") as HTMLElement;
const dims = document.getElementById("dims") as HTMLElement;
const confirmBox = document.getElementById("confirm") as HTMLElement;
const instructions = document.getElementById("instructions") as HTMLElement;

if (passive) {
  // Just draw the recording border around the chosen rect.
  document.body.classList.add("passive");
  instructions.hidden = true;
  const x = Number(params.get("x") ?? 0);
  const y = Number(params.get("y") ?? 0);
  const w = Number(params.get("w") ?? 0);
  const h = Number(params.get("h") ?? 0);
  Object.assign(selection.style, {
    left: `${x - 3}px`,
    top: `${y - 3}px`,
    width: `${w + 6}px`,
    height: `${h + 6}px`,
  });
  selection.hidden = false;
} else {
  document.body.classList.add("selecting");

  let startX = 0;
  let startY = 0;
  let rect = { x: 0, y: 0, width: 0, height: 0 };
  let dragging = false;
  let confirmed = false; // a rect is drawn and awaiting confirmation

  function apply(): void {
    Object.assign(selection.style, {
      left: `${rect.x}px`,
      top: `${rect.y}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
    });
    dims.textContent = `${rect.width} × ${rect.height}`;
    selection.classList.toggle("at-top", rect.y < 40);
    selection.classList.toggle("at-bottom", rect.y + rect.height > window.innerHeight - 70);
  }

  window.addEventListener("pointerdown", (e) => {
    if (confirmed && (e.target as HTMLElement).closest(".confirm")) return;
    confirmed = false;
    confirmBox.hidden = true;
    dragging = true;
    startX = e.clientX;
    startY = e.clientY;
    rect = { x: startX, y: startY, width: 0, height: 0 };
    selection.hidden = false;
    instructions.style.opacity = "0";
    apply();
  });

  window.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    rect = {
      x: Math.min(startX, e.clientX),
      y: Math.min(startY, e.clientY),
      width: Math.abs(e.clientX - startX),
      height: Math.abs(e.clientY - startY),
    };
    apply();
  });

  window.addEventListener("pointerup", () => {
    if (!dragging) return;
    dragging = false;
    if (rect.width < 40 || rect.height < 40) {
      selection.hidden = true;
      instructions.style.opacity = "1";
      return;
    }
    confirmed = true;
    confirmBox.hidden = false;
  });

  const go = () => {
    if (rect.width >= 40 && rect.height >= 40) api.regionSelected(rect);
  };

  document.getElementById("btnGo")!.addEventListener("click", go);
  document.getElementById("btnRedo")!.addEventListener("click", () => {
    confirmed = false;
    confirmBox.hidden = true;
    selection.hidden = true;
    instructions.style.opacity = "1";
  });

  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") api.regionCancel();
    if (e.key === "Enter" && confirmed) go();
  });
}
