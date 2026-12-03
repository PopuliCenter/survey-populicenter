/**
 * Toast — penghitung waktu ikut berhenti saat provider dilepas.
 * Timer yang tertinggal pernah menggagalkan CI (setState setelah jsdom ditutup).
 */
import React from 'react';
import { test, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { ToastProvider, useToast } from '../Toast.jsx';
import ToastContainer from '../ToastContainer.jsx';
import { toastSuccess } from '../../utils/toastBus';

function Pemicu() {
  const toast = useToast();
  return <button onClick={() => toast.success('Tersimpan')}>picu</button>;
}

afterEach(() => vi.useRealTimers());

test('tetap hilang sendiri setelah 4 detik', () => {
  vi.useFakeTimers();
  render(<ToastProvider><Pemicu /></ToastProvider>);
  fireEvent.click(screen.getByText('picu'));
  expect(screen.getByText('Tersimpan')).toBeInTheDocument();
  act(() => vi.advanceTimersByTime(4000));
  expect(screen.queryByText('Tersimpan')).not.toBeInTheDocument();
});

test('dilepas sebelum waktunya habis: tak ada timer tertinggal', () => {
  vi.useFakeTimers();
  const { unmount } = render(<ToastProvider><Pemicu /></ToastProvider>);
  const awal = vi.getTimerCount();
  fireEvent.click(screen.getByText('picu'));
  expect(vi.getTimerCount()).toBeGreaterThan(awal);
  unmount();
  vi.advanceTimersByTime(0);
  expect(vi.getTimerCount()).toBe(0);
});

test('ToastContainer (toastBus): dilepas lebih awal, tak ada timer tertinggal', () => {
  vi.useFakeTimers();
  const { unmount } = render(<ToastContainer />);
  act(() => { toastSuccess('Dari bus'); });
  expect(screen.getByText('Dari bus')).toBeInTheDocument();
  unmount();
  vi.advanceTimersByTime(0);
  expect(vi.getTimerCount()).toBe(0);
});
