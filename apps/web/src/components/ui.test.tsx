// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Modal } from './ui.js';

describe('Modal keyboard behavior', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('traps Tab, closes with Escape, and restores focus', async () => {
    const trigger = document.createElement('button');
    trigger.textContent = 'Open dialog';
    document.body.append(trigger);
    trigger.focus();

    const onClose = vi.fn();
    const { rerender } = render(
      <Modal
        open
        onClose={onClose}
        title="Dialog"
        footer={
          <>
            <button type="button">First action</button>
            <button type="button">Last action</button>
          </>
        }
      >
        <p>Dialog content</p>
      </Modal>,
    );

    const closeButton = screen.getByRole('button', { name: 'Tutup' });
    const lastAction = screen.getByRole('button', { name: 'Last action' });
    await waitFor(() => expect(document.activeElement).toBe(closeButton));

    fireEvent.keyDown(closeButton, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(lastAction);
    fireEvent.keyDown(lastAction, { key: 'Tab' });
    expect(document.activeElement).toBe(closeButton);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
    rerender(<Modal open={false} onClose={onClose} title="Dialog">Dialog content</Modal>);
    expect(document.activeElement).toBe(trigger);
    trigger.remove();
  });
});
