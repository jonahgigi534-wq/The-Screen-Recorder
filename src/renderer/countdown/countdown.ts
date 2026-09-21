export {}; // module scope

const api = window.api;

const num = document.getElementById("num")!;
let n = 3;

function tick(): void {
  num.textContent = String(n);
  num.classList.remove("tick");
  // restart the pop animation
  void num.offsetWidth;
  num.classList.add("tick");
  if (n === 0) return; // never reached; we finish at 1
  setTimeout(() => {
    n -= 1;
    if (n <= 0) api.countdownDone();
    else tick();
  }, 900);
}

tick();

window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") api.countdownCancel();
});
