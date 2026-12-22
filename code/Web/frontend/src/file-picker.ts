// Keep the native file input and its validation semantics; provide localized
// actions and filenames consistently across browsers and native WebViews.
export function enhanceFilePickers(host: HTMLElement): () => void {
  const observers: MutationObserver[] = [];
  for (const input of host.querySelectorAll<HTMLInputElement>('input[type=file]')) {
    const wrapper = document.createElement('div'); wrapper.className = 'file-picker';
    input.before(wrapper); wrapper.append(input); input.classList.add('sr-only'); input.tabIndex = -1;
    const action = document.createElement('button'); action.type = 'button'; action.textContent = 'Chọn tệp';
    const filename = document.createElement('span'); filename.id = `${input.id}-filename`; filename.className = 'file-picker-name';
    action.setAttribute('aria-describedby', filename.id);
    const title = input.closest('label')?.firstChild?.textContent?.trim();
    if (title) action.setAttribute('aria-label', `Chọn tệp: ${title}`);
    action.onclick = () => input.click();
    const update = () => { action.disabled = input.disabled; filename.textContent = input.files?.length ? [...input.files].map(file => `${file.name} · ${(file.size / 1024).toFixed(1)} KB`).join(', ') : 'Chưa chọn tệp'; };
    input.addEventListener('change', update);
    const observer = new MutationObserver(update); observer.observe(input, { attributes: true, attributeFilter: ['disabled'] }); observers.push(observer);
    wrapper.append(action, filename); update();
  }
  return () => observers.forEach(observer => observer.disconnect());
}
