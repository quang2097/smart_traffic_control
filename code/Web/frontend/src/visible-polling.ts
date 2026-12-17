export function pollWhileVisible(
  host: HTMLElement,
  refresh: () => void,
  interval = 2000,
) {
  const visible = () =>
    !document.hidden && host.isConnected && !host.closest("[hidden]");
  let wasVisible = visible();
  const changed = () => {
    const current = visible();
    if (current && !wasVisible) refresh();
    wasVisible = current;
  };
  const observer = new MutationObserver(changed);
  for (let node: HTMLElement | null = host; node; node = node.parentElement)
    observer.observe(node, { attributes: true, attributeFilter: ["hidden"] });
  document.addEventListener("visibilitychange", changed);
  const timer = setInterval(() => {
    if (visible()) refresh();
  }, interval);
  return () => {
    clearInterval(timer);
    observer.disconnect();
    document.removeEventListener("visibilitychange", changed);
  };
}
