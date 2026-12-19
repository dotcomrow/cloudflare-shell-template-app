if (new URLSearchParams(location.search).has("offline")) {
  document.querySelector("#status").textContent =
    "Internal Preview is unavailable. Check your connection and try again.";
  document.querySelector("a").textContent = "Try again";
}
