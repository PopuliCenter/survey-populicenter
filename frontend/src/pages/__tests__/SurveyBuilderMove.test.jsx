/**
 * SurveyBuilder — memindah pertanyaan: seret, ketik nomor tujuan, sisip saat
 * menambah, dan salinan tepat di bawah aslinya.
 */
import React from 'react';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import SurveyBuilder from '../SurveyBuilder.jsx';

vi.mock('../../services/api', () => ({
  default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));
vi.mock('../../utils/toastBus', () => ({
  toastError: vi.fn(), toastWarning: vi.fn(), toastSuccess: vi.fn(), toastInfo: vi.fn(),
  showToast: vi.fn(), default: vi.fn(), subscribeToasts: () => () => {},
}));

import api from '../../services/api';
import { toastError, toastSuccess, toastWarning } from '../../utils/toastBus';

const q = (id, order_index, over = {}) => ({
  id, survey_id: 's1', text: `Tanya ${id}`, type: 'short_text', order_index,
  is_required: false, options: null, skip_logic: null, auto_fill: null, ...over,
});
const survey = (questions, over = {}) => ({ id: 's1', title: 'Survei Uji', status: 'draft', questions, ...over });
const five = () => ['a', 'b', 'c', 'd', 'e'].map((id, i) => q(id, i));

const texts = () => screen.getAllByText(/^Tanya /).map((el) => el.textContent.replace('Tanya ', '')).join('');

async function open(data) {
  api.get.mockResolvedValue({ data });
  render(
    <MemoryRouter initialEntries={['/surveys/s1/builder']}>
      <Routes><Route path="/surveys/:id/builder" element={<SurveyBuilder />} /></Routes>
    </MemoryRouter>,
  );
  await screen.findByText('Tanya a');
}

// jsdom tak punya tata letak: tiap baris dianggap setinggi 100px berurutan.
function stubRows() {
  vi.spyOn(window.HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function rect() {
    const rows = [...document.querySelectorAll('[data-drag-id]')];
    const i = rows.indexOf(this);
    const top = i === -1 ? 0 : i * 100;
    const height = i === -1 ? 500 : 100;
    return { top, height, bottom: top + height, left: 0, right: 300, width: 300, x: 0, y: top };
  });
}

const grip = (n) => screen.getByRole('button', { name: `Seret pertanyaan ${n}` });

beforeEach(() => {
  vi.clearAllMocks();
  api.patch.mockResolvedValue({ data: [] });
  api.post.mockResolvedValue({ data: {} });
});
afterEach(() => vi.restoreAllMocks());

describe('seret dan lepas', () => {
  test('menyeret pertanyaan 1 ke bawah pertanyaan 4 menyimpan urutan baru', async () => {
    await open(survey(five()));
    stubRows();
    fireEvent.pointerDown(grip(1), { button: 0, clientY: 50, pointerId: 1 });
    fireEvent.pointerMove(window, { clientY: 360, pointerId: 1 });
    fireEvent.pointerUp(window, { clientY: 360, pointerId: 1 });

    await waitFor(() => expect(texts()).toBe('bcdae'));
    expect(api.patch).toHaveBeenCalledWith('/surveys/s1/questions/reorder', {
      order: [
        { id: 'b', order_index: 0 }, { id: 'c', order_index: 1 },
        { id: 'd', order_index: 2 }, { id: 'a', order_index: 3 },
      ],
    });
    expect(toastSuccess).toHaveBeenCalledWith('Pertanyaan dipindah dari nomor 1 ke nomor 4.');
  });

  test('Escape saat menyeret membatalkan; dilepas di tempat semula tak memanggil server', async () => {
    await open(survey(five()));
    stubRows();
    fireEvent.pointerDown(grip(1), { button: 0, clientY: 50, pointerId: 1 });
    fireEvent.pointerMove(window, { clientY: 460, pointerId: 1 });
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.pointerUp(window, { clientY: 460, pointerId: 1 });

    fireEvent.pointerDown(grip(2), { button: 0, clientY: 150, pointerId: 1 });
    fireEvent.pointerMove(window, { clientY: 170, pointerId: 1 });
    fireEvent.pointerUp(window, { clientY: 170, pointerId: 1 });

    expect(api.patch).not.toHaveBeenCalled();
    expect(texts()).toBe('abcde');
  });

  test('ditolak server → urutan kembali dan alasannya tampil', async () => {
    api.patch.mockRejectedValue({ response: { data: { error: 'Blok acak tak boleh di dalam lompatan.' } } });
    await open(survey(five()));
    fireEvent.click(screen.getByRole('button', { name: 'Pindah pertanyaan 1 ke bawah' }));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith('Blok acak tak boleh di dalam lompatan.'));
    expect(texts()).toBe('abcde');
  });
});

describe('ketik nomor tujuan', () => {
  async function moveTo(from, to) {
    fireEvent.click(screen.getByRole('button', { name: `Pindahkan pertanyaan ${from} ke nomor lain` }));
    const input = screen.getByRole('spinbutton', { name: `Nomor tujuan pertanyaan ${from}` });
    fireEvent.change(input, { target: { value: String(to) } });
    fireEvent.submit(input.closest('form'));
  }

  test('pertanyaan 5 ke nomor 2', async () => {
    await open(survey(five()));
    await moveTo(5, 2);
    await waitFor(() => expect(texts()).toBe('aebcd'));
  });

  test('lompatan yang jadi bermasalah diperingatkan', async () => {
    const jump = [{ conditions: [{ question_id: 'a', operator: 'equals', value: '1' }], action: 'jump_to', target_question_id: 'd' }];
    const list = five();
    list[0].skip_logic = jump;
    await open(survey(list));
    await moveTo(4, 1);
    await waitFor(() => expect(toastWarning).toHaveBeenCalledWith(
      expect.stringMatching(/lompatan.*nomor 2/i), expect.anything(),
    ));
  });

  test('survei aktif: minta konfirmasi dulu, "Batal" tak mengubah apa pun', async () => {
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await open(survey(five(), { status: 'active' }));
    await moveTo(5, 2);
    expect(ask).toHaveBeenCalledWith(expect.stringMatching(/sedang aktif/i));
    expect(api.patch).not.toHaveBeenCalled();
  });
});

describe('penambahan', () => {
  test('pertanyaan baru bisa langsung diletakkan di nomor tertentu', async () => {
    await open(survey(five()));
    fireEvent.click(screen.getAllByRole('button', { name: /tambah pertanyaan/i })[0]);
    const dialog = await screen.findByRole('dialog');
    const pos = within(dialog).getByRole('spinbutton', { name: 'Letakkan di nomor' });
    expect(pos).toHaveValue(6);

    fireEvent.change(within(dialog).getByLabelText(/teks pertanyaan/i), { target: { value: 'Tanya z' } });
    fireEvent.change(within(dialog).getByLabelText('Tipe Pertanyaan'), { target: { value: 'short_text' } });
    fireEvent.change(pos, { target: { value: '2' } });
    api.post.mockResolvedValue({ data: { id: 'z', order_index: 5 } });
    api.get.mockResolvedValue({ data: survey([...five(), q('z', 5)]) });
    fireEvent.submit(pos.closest('form'));

    await waitFor(() => expect(texts()).toBe('azbcde'));
    expect(api.patch.mock.calls[0][1].order[0]).toEqual({ id: 'z', order_index: 1 });
  });

  // Daftar yang sempat hilang melempar posisi gulir ke atas.
  test('memuat ulang setelah menambah tidak mengosongkan daftar', async () => {
    await open(survey(five()));
    api.post.mockResolvedValue({ data: { id: 'z', order_index: 5 } });
    api.get.mockReturnValue(new Promise(() => {}));
    fireEvent.click(screen.getByRole('button', { name: 'Duplikat pertanyaan 2' }));
    await waitFor(() => expect(api.get.mock.calls.filter(([u]) => u === '/surveys/s1').length).toBeGreaterThan(1));
    expect(screen.queryByText('Memuat data survei…')).not.toBeInTheDocument();
    expect(texts()).toBe('abcde');
  });

  test('layar digulir ke pertanyaan yang baru ditambahkan', async () => {
    const scroll = vi.fn();
    window.HTMLElement.prototype.scrollIntoView = scroll;
    await open(survey(five()));
    api.post.mockResolvedValue({ data: { id: 'z', order_index: 5 } });
    api.get.mockResolvedValue({ data: survey([...five(), q('z', 5)]) });
    fireEvent.click(screen.getByRole('button', { name: 'Duplikat pertanyaan 2' }));
    await waitFor(() => expect(scroll).toHaveBeenCalled());
    expect(scroll.mock.contexts[0].dataset.dragId).toBe('z');
  });

  test('salinan muncul tepat di bawah aslinya', async () => {
    await open(survey(five()));
    api.post.mockResolvedValue({ data: { id: 'z', order_index: 5 } });
    api.get.mockResolvedValue({ data: survey([...five(), q('z', 5)]) });
    fireEvent.click(screen.getByRole('button', { name: 'Duplikat pertanyaan 2' }));
    await waitFor(() => expect(texts()).toBe('abzcde'));
  });
});
