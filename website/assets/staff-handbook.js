for (const button of document.querySelectorAll('[data-copy-script]')) {
    const text = document.getElementById(button.dataset.copyScript);
    const status = button.parentElement.querySelector('[data-copy-feedback]');
    if (!(text instanceof HTMLTextAreaElement) || !status) continue;
    button.hidden = false;
    button.addEventListener('click', async () => {
        try {
            await navigator.clipboard.writeText(text.value);
            status.textContent = 'Copied. Check the recipient before sending it.';
        } catch {
            text.focus();
            text.select();
            status.textContent = 'Text selected. Copy it manually.';
        }
    });
}
