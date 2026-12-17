window.__tipzRetryExternalAsset = (element) => {
  if (!element || element.dataset.sriFallbackApplied === "true") return;
  element.dataset.sriFallbackApplied = "true";
  const fallback = element.cloneNode(true);
  fallback.removeAttribute("integrity");
  fallback.removeAttribute("crossorigin");
  element.replaceWith(fallback);
};
