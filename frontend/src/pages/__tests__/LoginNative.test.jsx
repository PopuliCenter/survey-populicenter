/**
 * Login di aplikasi HP (Capacitor): logo, judul, dan kaki halaman di tengah.
 * Di browser tetap rata kiri. jsdom tak menghitung tata letak, jadi yang dijaga
 * adalah kelas perataannya.
 */
import React from 'react';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const native = vi.hoisted(() => ({ value: false }));
vi.mock('../../utils/capacitorBridge', async () => ({
  ...(await vi.importActual('../../utils/capacitorBridge')),
  isNativePlatform: () => native.value,
  addBackButtonListener: vi.fn().mockResolvedValue(() => {}),
}));
vi.mock('../../services/api', () => ({ default: { post: vi.fn(), get: vi.fn() } }));

import Login from '../Login';

const renderLogin = () => render(<MemoryRouter><Login /></MemoryRouter>);
const centered = (el) => el.closest('.text-center') !== null;

beforeEach(() => { native.value = false; });

describe('Login', () => {
  test('aplikasi HP: logo, judul, dan kaki halaman di tengah; label isian tetap rata kiri', () => {
    native.value = true;
    renderLogin();
    const logo = document.querySelector('img[alt="Populi Center"]');
    expect(logo.className).toMatch(/\bmx-auto\b/);
    expect(centered(screen.getByRole('heading', { name: 'Masuk' }))).toBe(true);
    expect(centered(screen.getByText(/Populi Center ·/))).toBe(true);
    expect(centered(screen.getByText('Email'))).toBe(false);
  });

  test('browser: tetap rata kiri', () => {
    renderLogin();
    expect(document.querySelector('img[alt="Populi Center"]').className).not.toMatch(/\bmx-auto\b/);
    expect(centered(screen.getByRole('heading', { name: 'Masuk' }))).toBe(false);
  });
});
