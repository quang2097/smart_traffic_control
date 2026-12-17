export function confirmAction(title: string, description: string, action: string): Promise<boolean> {
  return new Promise(resolve => {
    const dialog = document.createElement('dialog'); dialog.className = 'ai-dialog'; dialog.setAttribute('aria-labelledby', 'simulation-action-title');
    const heading = document.createElement('h2'); heading.id = 'simulation-action-title'; heading.textContent = title;
    const text = document.createElement('p'); text.textContent = description;
    const cancel = document.createElement('button'); cancel.type = 'button'; cancel.textContent = 'Quay lại'; cancel.autofocus = true;
    const confirm = document.createElement('button'); confirm.type = 'button'; confirm.className = 'danger'; confirm.textContent = action;
    cancel.onclick = () => dialog.close(); confirm.onclick = () => dialog.close('confirm');
    dialog.append(heading, text, cancel, confirm); document.body.append(dialog);
    dialog.addEventListener('close', () => { resolve(dialog.returnValue === 'confirm'); dialog.remove(); }, { once: true });
    dialog.showModal();
  });
}
